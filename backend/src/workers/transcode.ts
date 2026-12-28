import {mkdir, mkdtemp, readdir, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {UnrecoverableError, type Job} from 'bullmq';

import {loadEnv} from '../config/env.js';
import type {VideoRepository} from '../db/repositories/video-repository.js';
import {h264Args} from '../media/encode.js';
import {FfmpegError, runFfmpeg} from '../media/ffmpeg.js';
import type {JobData, JobResults, TranscodeResult} from '../queues/contracts.js';
import {createWorker, onFinalFailure, shutdownOnSignal} from '../queues/worker.js';
import {CACHE, keys} from '../storage/keys.js';
import type {StorageProvider} from '../storage/storage-provider.js';
import {createWorkerRuntime} from './runtime.js';

export interface TranscodeDeps {
  videos: VideoRepository;
  storage: StorageProvider;
  tmpDir: string;
  preset: string;
  threads: number;
  timeoutMs: number;
  onEncoded?: (rendition: string, realtime: number) => void;
  progressIntervalMs?: number;
}

const TMP_PREFIX = 'klip-transcode-';
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export async function transcodeRendition(
  deps: TranscodeDeps,
  data: JobData<'transcode'>,
  job?: Pick<Job<JobData<'transcode'>, JobResults['transcode']>, 'updateProgress'>,
): Promise<TranscodeResult> {
  const {videos, storage} = deps;
  const {videoId, renditionId, rendition, gopFrames} = data;

  const video = await videos.findById(videoId);
  if (!video?.sourceKey) throw new UnrecoverableError(`Video ${videoId} not found`);
  if (video.status === 'canceled' || video.status === 'failed') {
    throw new UnrecoverableError(`Video is ${video.status}`);
  }
  const row = await videos.findRendition(renditionId);
  if (!row) throw new UnrecoverableError(`Rendition ${renditionId} not found`);

  const mp4Key = keys.renditionMp4(videoId, rendition.name);

  if (row.status === 'transcoded' && row.mp4Key) {
    const existing = await storage.head(row.mp4Key);
    if (existing) {
      return {
        renditionId,
        name: rendition.name,
        mp4Key: row.mp4Key,
        sizeBytes: existing.sizeBytes,
        encodeMs: row.encodeMs ?? 0,
      };
    }
  }

  await videos.updateRendition(renditionId, {status: 'transcoding', progress: 0});
  await mkdir(deps.tmpDir, {recursive: true});
  const dir = await mkdtemp(join(deps.tmpDir, TMP_PREFIX));
  const output = join(dir, `${rendition.name}.mp4`);
  const controller = new AbortController();
  const started = Date.now();
  const interval = deps.progressIntervalMs ?? 2000;
  let lastReport = 0;
  let reporting: Promise<void> = Promise.resolve();

  try {
    const input = await storage.presignGet(video.sourceKey, 6 * 3600);
    await runFfmpeg(
      h264Args(input, output, rendition, {
        gopFrames,
        preset: deps.preset,
        threads: deps.threads,
        inputIsUrl: true,
      }),
      {
        durationMs: video.durationMs ?? undefined,
        timeoutMs: deps.timeoutMs,
        signal: controller.signal,
        onProgress: (p) => {
          const now = Date.now();
          if (now - lastReport < interval) return;
          lastReport = now;
          reporting = reporting.then(async () => {
            await job?.updateProgress(p.percent);
            await videos.updateRendition(renditionId, {progress: p.percent});
            await videos.refreshProgress(videoId);
            const current = await videos.findById(videoId);
            if (current?.status === 'canceled' || current?.status === 'failed') {
              controller.abort();
            }
          });
        },
      },
    );
    await reporting;

    const {size} = await stat(output);
    await storage.putFile(mp4Key, output, {contentType: 'video/mp4', cacheControl: CACHE.private});
    const encodeMs = Date.now() - started;
    await videos.updateRendition(renditionId, {
      status: 'transcoded',
      progress: 100,
      mp4Key,
      sizeBytes: BigInt(size),
      encodeMs,
    });
    await videos.refreshProgress(videoId);
    if (video.durationMs) deps.onEncoded?.(rendition.name, video.durationMs / encodeMs);
    const realtime = video.durationMs
      ? ` (${(video.durationMs / encodeMs).toFixed(1)}× realtime)`
      : '';
    await videos.addEvent(
      videoId,
      'transcode',
      `${rendition.name} encoded in ${(encodeMs / 1000).toFixed(1)}s, ${mb(size)}${realtime}`,
    );
    await job?.updateProgress(100);
    return {renditionId, name: rendition.name, mp4Key, sizeBytes: size, encodeMs};
  } catch (err) {
    await reporting.catch(() => undefined);
    if (controller.signal.aborted) {
      await videos.updateRendition(renditionId, {status: 'failed'});
      throw new UnrecoverableError('Video was canceled during encoding');
    }
    if (
      err instanceof FfmpegError &&
      /Invalid data found|could not find codec/i.test(err.stderrTail)
    ) {
      throw new UnrecoverableError(err.message);
    }
    throw err;
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

export async function sweepTempDirs(tmpDir: string, olderThanMs = 6 * 3600_000): Promise<number> {
  let removed = 0;
  const entries = await readdir(tmpDir, {withFileTypes: true}).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(TMP_PREFIX)) continue;
    const path = join(tmpDir, entry.name);
    const {mtimeMs} = await stat(path);
    if (Date.now() - mtimeMs > olderThanMs) {
      await rm(path, {recursive: true, force: true});
      removed++;
    }
  }
  return removed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = loadEnv();
  const runtime = createWorkerRuntime('transcode-worker', env);
  await sweepTempDirs(env.WORK_TMP_DIR);
  const worker = createWorker(
    'transcode',
    (data, job) =>
      transcodeRendition(
        {
          videos: runtime.videos,
          storage: runtime.storage,
          tmpDir: env.WORK_TMP_DIR,
          preset: env.TRANSCODE_PRESET,
          threads: env.TRANSCODE_THREADS,
          timeoutMs: env.TRANSCODE_TIMEOUT_MS,
        },
        data,
        job,
      ),
    {
      redisUrl: env.REDIS_URL,
      prefix: env.QUEUE_PREFIX,
      concurrency: env.TRANSCODE_CONCURRENCY,
      log: runtime.log,
    },
  );
  runtime.instrument(worker);
  onFinalFailure(
    worker,
    async (job, err) => {
      await runtime.videos.updateRendition(job.data.renditionId, {status: 'failed'});
      await runtime.failVideo(job.data.videoId, err.message);
    },
    runtime.log,
    runtime.pipeline,
  );
  runtime.log.info({concurrency: env.TRANSCODE_CONCURRENCY}, 'transcode-worker started');
  shutdownOnSignal([worker], () => runtime.close(), runtime.log);
}
