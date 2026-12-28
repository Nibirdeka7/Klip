import {mkdir, mkdtemp, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Rendition} from '@prisma/client';
import {UnrecoverableError} from 'bullmq';

import {loadEnv} from '../config/env.js';
import type {VideoRepository} from '../db/repositories/video-repository.js';
import {runFfmpeg} from '../media/ffmpeg.js';
import {
  avcCodec,
  buildMasterPlaylist,
  hlsArgs,
  hlsContentType,
  mapLimit,
  measureBandwidth,
  type Variant,
} from '../media/hls.js';
import {probe} from '../media/probe.js';
import type {JobData, PackageResult} from '../queues/contracts.js';
import type {Pipeline} from '../queues/pipeline.js';
import {createWorker, onFinalFailure, shutdownOnSignal} from '../queues/worker.js';
import {CACHE, keys} from '../storage/keys.js';
import type {StorageProvider} from '../storage/storage-provider.js';
import {createWorkerRuntime} from './runtime.js';

export interface PackageDeps {
  videos: VideoRepository;
  storage: StorageProvider;
  pipeline: Pipeline;
  tmpDir: string;
  keepRenditionMp4: boolean;
  segmentSeconds?: number;
}

const TMP_PREFIX = 'klip-package-';

export async function packageVideo(
  deps: PackageDeps,
  {videoId}: JobData<'package'>,
): Promise<PackageResult> {
  const {videos, storage} = deps;
  const video = await videos.findById(videoId);
  if (!video) throw new UnrecoverableError(`Video ${videoId} not found`);
  const masterKey = keys.master(videoId);
  if (video.status === 'ready') {
    const done = await videos.listRenditions(videoId);
    return {masterKey, renditions: done.map((r) => r.name)};
  }
  if (video.status !== 'processing') throw new UnrecoverableError(`Video is ${video.status}`);

  const renditions = await videos.listRenditions(videoId);
  const missing = renditions.filter(
    (r) => !r.mp4Key || (r.status !== 'transcoded' && r.status !== 'packaged'),
  );
  if (renditions.length === 0 || missing.length > 0) {
    throw new Error(`Renditions not ready: ${missing.map((r) => r.name).join(', ') || 'none'}`);
  }
  await videos.addEvent(videoId, 'package', `Packaging ${renditions.length} renditions as HLS`);

  await mkdir(deps.tmpDir, {recursive: true});
  const root = await mkdtemp(join(deps.tmpDir, TMP_PREFIX));
  try {
    const variants: Variant[] = [];
    let segments = 0;
    for (const [i, rendition] of renditions.entries()) {
      const {variant, segmentCount} = await packageRendition(deps, videoId, rendition, root);
      variants.push(variant);
      segments += segmentCount;
      await videos.update(videoId, {progress: 85 + Math.floor((10 * (i + 1)) / renditions.length)});
    }

    await storage.put(masterKey, buildMasterPlaylist(variants), {
      contentType: hlsContentType('master.m3u8'),
      cacheControl: CACHE.playlist,
    });

    const ready = await videos.transition(videoId, 'ready', {progress: 100, readyAt: new Date()});
    if (!ready) throw new UnrecoverableError('Video was canceled while packaging');
    await videos.addEvent(
      videoId,
      'ready',
      `Ready: ${variants.length} renditions, ${segments} segments, ${masterKey.split('/').pop()}`,
    );
    await deps.pipeline.enqueueNotify(videoId, video.userId, 'video.ready');

    if (!deps.keepRenditionMp4) await storage.deletePrefix(`work/${videoId}/`);
    return {masterKey, renditions: renditions.map((r) => r.name)};
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

async function packageRendition(
  deps: PackageDeps,
  videoId: string,
  rendition: Rendition,
  root: string,
): Promise<{variant: Variant; segmentCount: number}> {
  const {storage, videos} = deps;
  const dir = join(root, rendition.name);
  await mkdir(dir);
  const input = await storage.presignGet(rendition.mp4Key ?? '', 3600);
  await runFfmpeg(hlsArgs(input, dir, deps.segmentSeconds ?? 2));

  const normalizedDir = dir.replaceAll('\\', '/');
  await runFfmpeg(hlsArgs(input, normalizedDir, deps.segmentSeconds ?? 2));

  const [bandwidth, info] = await Promise.all([
    measureBandwidth(dir),
    probe(input),
  ]);

  const prefix = keys.renditionDir(videoId, rendition.name);
  const files = await readdir(dir);
  await mapLimit(files, 8, (file) =>
    storage.putFile(`${prefix}${file}`, join(dir, file), {
      contentType: hlsContentType(file),
      cacheControl: file.endsWith('.m3u8') ? CACHE.playlist : CACHE.immutable,
    }),
  );
  await videos.updateRendition(rendition.id, {
    status: 'packaged',
    playlistKey: `${prefix}index.m3u8`,
  });

  const codecs = [avcCodec(info.videoProfile, info.videoLevel), info.hasAudio ? 'mp4a.40.2' : null]
    .filter(Boolean)
    .join(',');
  return {
    segmentCount: bandwidth.segments,
    variant: {
      uri: `${rendition.name}/index.m3u8`,
      bandwidth: bandwidth.peak,
      averageBandwidth: bandwidth.average,
      width: rendition.width,
      height: rendition.height,
      fps: info.fps,
      codecs,
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = loadEnv();
  const runtime = createWorkerRuntime('package-worker', env);
  const worker = createWorker(
    'package',
    (data) =>
      packageVideo(
        {
          videos: runtime.videos,
          storage: runtime.storage,
          pipeline: runtime.pipeline,
          tmpDir: env.WORK_TMP_DIR,
          keepRenditionMp4: env.KEEP_RENDITION_MP4,
          segmentSeconds: env.HLS_SEGMENT_SECONDS,
        },
        data,
      ),
    {
      redisUrl: env.REDIS_URL,
      prefix: env.QUEUE_PREFIX,
      concurrency: env.PACKAGE_CONCURRENCY,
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
  runtime.log.info({concurrency: env.PACKAGE_CONCURRENCY}, 'package-worker started');
  shutdownOnSignal([worker], () => runtime.close(), runtime.log);
}
