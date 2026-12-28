import {createApp} from './app.js';
import {loadEnv} from './config/env.js';
import {createLogger} from './config/logger.js';
import {getPrisma} from './db/prisma.js';
import {VideoRepository} from './db/repositories/video-repository.js';
import {LiveHub, LivePublisher} from './queues/live.js';
import {Pipeline} from './queues/pipeline.js';
import {RateLimiter} from './queues/rate-limit.js';
import {createStorageFromEnv} from './storage/s3-storage-provider.js';

const env = loadEnv();
const log = createLogger('api');
const prisma = getPrisma(env.DATABASE_URL);
const storage = createStorageFromEnv(env);
const pipeline = new Pipeline({
  redisUrl: env.REDIS_URL,
  prefix: env.QUEUE_PREFIX,
  onError: (err) => log.error({err: err.message}, 'redis pipeline error'),
});
const liveHub = new LiveHub({
  redisUrl: env.REDIS_URL,
  prefix: env.QUEUE_PREFIX,
  onError: (err) => log.error({err: err.message}, 'live hub error'),
});
const limiter = new RateLimiter(env.REDIS_URL, env.QUEUE_PREFIX);

const videos = new VideoRepository(prisma);
const livePublisher = new LivePublisher({
  redisUrl: env.REDIS_URL,
  prefix: env.QUEUE_PREFIX,
  onError: (err) => log.error({err: err.message}, 'live publish error'),
  load: async (id) => {
    const v = await videos.findById(id);
    return v ? {userId: v.userId, status: v.status, progress: v.progress, error: v.error} : undefined;
  },
});

const app = createApp({
  env,
  prisma,
  storage,
  pipeline,
  liveHub,
  limiter,
  log,
  videoOptions: {onChange: livePublisher.videoChanged},
});

const server = app.listen(env.PORT, () => {
  log.info({port: env.PORT}, 'Klip API listening');
});

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log.info({signal}, 'shutting down');
  server.close();
  await livePublisher.close();
  await liveHub.close();
  await limiter.close();
  await pipeline.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
