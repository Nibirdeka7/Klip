import {fileURLToPath} from 'node:url';

import {loadEnv} from '../config/env.js';
import type {VideoRepository} from '../db/repositories/video-repository.js';
import {WebhookRepository} from '../db/repositories/webhook-repository.js';
import {createWorker, onFinalFailure, shutdownOnSignal} from '../queues/worker.js';
import {deliver, fanOut, type NotifyDeps} from '../services/webhook-service.js';
import type {StorageProvider} from '../storage/storage-provider.js';
import {createWorkerRuntime} from './runtime.js';

export interface MaintenanceDeps {
  videos: VideoRepository;
  storage: StorageProvider;
  staleUploadMs?: number;
}

export async function sweepStaleUploads(deps: MaintenanceDeps): Promise<number> {
  const before = new Date(Date.now() - (deps.staleUploadMs ?? 24 * 3600_000));
  const stale = await deps.videos.listStaleUploads(before);
  let changed = 0;
  for (const video of stale) {
    if (video.sourceKey && video.uploadId) {
      await deps.storage
        .abortMultipartUpload(video.sourceKey, video.uploadId)
        .catch(() => undefined);
    }
    const canceled = await deps.videos.transition(video.id, 'canceled', {
      uploadId: null,
      error: 'Upload was never completed',
    });
    if (canceled) {
      await deps.videos.addEvent(video.id, 'cleanup', 'Abandoned upload canceled');
      changed++;
    }
  }
  return changed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = loadEnv();
  const runtime = createWorkerRuntime('notify-worker', env);
  const webhooks = new WebhookRepository(runtime.prisma);
  const deps: NotifyDeps = {
    videos: runtime.videos,
    webhooks,
    storage: runtime.storage,
    pipeline: runtime.pipeline,
    allowPrivate: env.WEBHOOK_ALLOW_PRIVATE,
    timeoutMs: env.WEBHOOK_TIMEOUT_MS,
  };
  const options = {
    redisUrl: env.REDIS_URL,
    prefix: env.QUEUE_PREFIX,
    concurrency: env.NOTIFY_CONCURRENCY,
    log: runtime.log,
  };

  const notifyWorker = createWorker('notify', (data) => fanOut(deps, data), options);
  const deliverWorker = createWorker(
    'deliver',
    (data, job) => deliver(deps, data, job.attemptsMade + 1),
    options,
  );
  const maintenanceWorker = createWorker(
    'maintenance',
    async ({task}) => {
      if (task === 'stale-uploads') return {changed: await sweepStaleUploads(deps)};
      return {changed: 0};
    },
    {...options, concurrency: 1},
  );

  await runtime.pipeline
    .queue('maintenance')
    .upsertJobScheduler(
      'stale-uploads',
      {every: 15 * 60_000},
      {name: 'stale-uploads', data: {task: 'stale-uploads'}},
    );

  onFinalFailure(notifyWorker, async () => undefined, runtime.log, runtime.pipeline);
  onFinalFailure(
    deliverWorker,
    async (job, err) => {
      const found = await webhooks.findDelivery(job.data.deliveryId);
      if (found && found.delivery.status !== 'delivered') {
        await webhooks.recordAttempt(job.data.deliveryId, {
          status: 'failed',
          attempts: job.attemptsMade,
          lastStatusCode: found.delivery.lastStatusCode,
          lastError: found.delivery.lastError ?? err.message,
        });
      }
    },
    runtime.log,
    runtime.pipeline,
  );

  const workers = [notifyWorker, deliverWorker, maintenanceWorker];
  runtime.instrument(notifyWorker);
  runtime.instrument(deliverWorker);
  runtime.instrument(maintenanceWorker);
  if (env.WEBHOOK_ALLOW_PRIVATE) runtime.log.warn('WEBHOOK_ALLOW_PRIVATE is on: development only');
  runtime.log.info({concurrency: env.NOTIFY_CONCURRENCY}, 'notify-worker started');
  shutdownOnSignal(workers, () => runtime.close(), runtime.log);
}
