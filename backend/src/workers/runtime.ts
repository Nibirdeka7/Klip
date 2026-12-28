import type {PrismaClient} from '@prisma/client';
import type {Worker} from 'bullmq';

import type {Env} from '../config/env.js';
import {createLogger, type Logger} from '../config/logger.js';
import {
  createMetrics,
  instrumentWorker,
  startMetricsServer,
  type Metrics,
} from '../config/metrics.js';
import {getPrisma} from '../db/prisma.js';
import {VideoRepository} from '../db/repositories/video-repository.js';
import type {WebhookEvent} from '../queues/contracts.js';
import {LivePublisher} from '../queues/live.js';
import {Pipeline} from '../queues/pipeline.js';
import {createStorageFromEnv, type S3StorageProvider} from '../storage/s3-storage-provider.js';

export interface WorkerRuntime {
  prisma: PrismaClient;
  videos: VideoRepository;
  storage: S3StorageProvider;
  pipeline: Pipeline;
  live: LivePublisher;
  log: Logger;
  metrics: Metrics;
  instrument(worker: Worker<any, any>): void;
  failVideo(videoId: string, reason: string): Promise<void>;
  notify(videoId: string, userId: string, event: WebhookEvent): Promise<void>;
  close(): Promise<void>;
}

export function createWorkerRuntime(service: string, env: Env): WorkerRuntime {
  const log = createLogger(service);
  const metrics = createMetrics(service);
  const prisma = getPrisma(env.DATABASE_URL);
  const pipeline = new Pipeline({
    redisUrl: env.REDIS_URL,
    prefix: env.QUEUE_PREFIX,
    onError: (err) => log.error({err: err.message}, 'redis error'),
  });

  const server =
    env.METRICS_PORT > 0
      ? startMetricsServer(
          env.METRICS_PORT,
          metrics.registry,
          () => pipeline.isAvailable(),
          (err) => log.error({err: err.message, port: env.METRICS_PORT}, 'metrics server failed'),
        )
      : null;

  const live = new LivePublisher({
    redisUrl: env.REDIS_URL,
    prefix: env.QUEUE_PREFIX,
    onError: (err) => log.error({err: err.message}, 'live publish failed'),
    load: async (id) => {
      const v = await videos.findById(id);
      return v ? {userId: v.userId, status: v.status, progress: v.progress, error: v.error} : undefined;
    },
  });

  const videos: VideoRepository = new VideoRepository(prisma, {onChange: live.videoChanged});

  return {
    prisma,
    videos,
    storage: createStorageFromEnv(env),
    pipeline,
    live,
    log,
    metrics,
    instrument: (worker) => instrumentWorker(worker, metrics),
    async failVideo(videoId, reason) {
      const failed = await videos.fail(videoId, reason);
      if (failed) await pipeline.enqueueNotify(videoId, failed.userId, 'video.failed');
    },
    notify: (videoId, userId, event) => pipeline.enqueueNotify(videoId, userId, event),
    async close() {
      server?.close();
      await live.close();
      await pipeline.close();
      await prisma.$disconnect();
    },
  };
}
