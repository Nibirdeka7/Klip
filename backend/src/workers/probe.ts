import {fileURLToPath} from 'node:url';
import type {Video} from '@prisma/client';
import {UnrecoverableError} from 'bullmq';

import {loadEnv} from '../config/env.js';
import type {VideoRepository} from '../db/repositories/video-repository.js';
import {gopFrames, planRenditions} from '../media/ladder.js';
import {probe, ProbeError, type MediaInfo} from '../media/probe.js';
import type {JobData, ProbeResult} from '../queues/contracts.js';
import type {Pipeline} from '../queues/pipeline.js';
import {createWorker, onFinalFailure, shutdownOnSignal} from '../queues/worker.js';
import type {StorageProvider} from '../storage/storage-provider.js';
import {createWorkerRuntime} from './runtime.js';

export interface ProbeDeps {
  videos: VideoRepository;
  storage: StorageProvider;
  pipeline: Pipeline;
  maxDurationMs: number;
  onProcessing?: (video: Video) => Promise<void>;
  probe?: (input: string) => Promise<MediaInfo>;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export async function probeVideo(
  deps: ProbeDeps,
  {videoId}: JobData<'probe'>,
): Promise<ProbeResult> {
  const {videos, storage, pipeline} = deps;
  const video = await videos.findById(videoId);
  if (!video) throw new UnrecoverableError(`Video ${videoId} not found`);
  if (!video.sourceKey) throw new UnrecoverableError(`Video ${videoId} has no source`);

  if (video.status === 'uploaded') {
    await videos.transition(videoId, 'probing', {progress: 1});
    await videos.addEvent(videoId, 'probe', 'Probing source');
  } else if (video.status !== 'probing' && video.status !== 'processing') {
    return {durationMs: video.durationMs ?? 0, renditions: []};
  }

  const url = await storage.presignGet(video.sourceKey, 15 * 60);
  let info: MediaInfo;
  try {
    info = await (deps.probe ?? probe)(url);
  } catch (err) {
    if (err instanceof ProbeError && err.invalidMedia) throw new UnrecoverableError(err.message);
    throw err;
  }
  if (info.durationMs > deps.maxDurationMs) {
    throw new UnrecoverableError(
      `Video is ${seconds(info.durationMs)} long; the limit is ${seconds(deps.maxDurationMs)}`,
    );
  }
  if (Math.min(info.width, info.height) < 64) {
    throw new UnrecoverableError(`Video is too small (${info.width}×${info.height})`);
  }

  const plan = planRenditions(info);
  const gop = gopFrames(info.fps);
  await videos.update(videoId, {
    durationMs: info.durationMs,
    width: info.width,
    height: info.height,
    fps: info.fps,
    videoCodec: info.videoCodec,
    audioCodec: info.audioCodec,
    hasAudio: info.hasAudio,
  });

  await videos.createRenditions(plan.map((r) => ({videoId, ...r})));
  const rows = (await videos.listRenditions(videoId)).filter((r) =>
    plan.some((p) => p.name === r.name),
  );

  if (video.status !== 'processing') {
    const moved = await videos.transition(videoId, 'processing', {progress: 5});
    if (!moved) return {durationMs: info.durationMs, renditions: []};
    await deps.onProcessing?.(moved);
    await videos.addEvent(
      videoId,
      'probe',
      `${info.width}×${info.height} ${info.videoCodec} ${info.fps}fps, ${seconds(info.durationMs)}` +
        `${info.hasAudio ? '' : ', no audio'} → ${plan.map((r) => r.name).join(', ')}`,
    );
  }

  await pipeline.startProcessing({
    videoId,
    durationMs: info.durationMs,
    gopFrames: gop,
    renditions: rows.map((r) => ({
      id: r.id,
      name: r.name,
      width: r.width,
      height: r.height,
      videoBitrateKbps: r.videoBitrateKbps,
      audioBitrateKbps: r.audioBitrateKbps,
    })),
  });
  return {durationMs: info.durationMs, renditions: rows.map((r) => r.name)};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = loadEnv();
  const runtime = createWorkerRuntime('probe-worker', env);
  const worker = createWorker(
    'probe',
    (data) =>
      probeVideo(
        {
          videos: runtime.videos,
          storage: runtime.storage,
          pipeline: runtime.pipeline,
          maxDurationMs: env.MAX_DURATION_MS,
          onProcessing: (v) => runtime.notify(v.id, v.userId, 'video.processing'),
        },
        data,
      ),
    {
      redisUrl: env.REDIS_URL,
      prefix: env.QUEUE_PREFIX,
      concurrency: env.PROBE_CONCURRENCY,
      log: runtime.log,
    },
  );
  runtime.instrument(worker);
  onFinalFailure(
    worker,
    (job, err) => runtime.failVideo(job.data.videoId, err.message),
    runtime.log,
    runtime.pipeline,
  );
  runtime.log.info({concurrency: env.PROBE_CONCURRENCY}, 'probe-worker started');
  shutdownOnSignal([worker], () => runtime.close(), runtime.log);
}
