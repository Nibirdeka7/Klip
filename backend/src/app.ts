import type {PrismaClient} from '@prisma/client';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, {type Express} from 'express';

import type {Env} from './config/env.js';
import {createLogger, type Logger} from './config/logger.js';
import {createApiMetrics, createMetrics, type Metrics} from './config/metrics.js';
import {ApiKeyRepository} from './db/repositories/api-key-repository.js';
import {UserRepository} from './db/repositories/user-repository.js';
import {VideoRepository, type VideoRepositoryOptions} from './db/repositories/video-repository.js';
import {WebhookRepository} from './db/repositories/webhook-repository.js';
import {TooManyRequestsError} from './lib/errors.js';
import {loadAuth} from './middleware/auth.js';
import {errorHandler, notFoundHandler} from './middleware/error-handler.js';
import type {LiveHub} from './queues/live.js';
import type {Pipeline} from './queues/pipeline.js';
import type {RateLimiter} from './queues/rate-limit.js';
import {ADMIN_BASE_PATH, adminRoutes} from './routes/admin.js';
import {apiKeyRoutes} from './routes/api-keys.js';
import {authRoutes} from './routes/auth.js';
import {healthRoutes} from './routes/health.js';
import {liveRoutes} from './routes/live.js';
import {meRoutes} from './routes/me.js';
import {videoRoutes} from './routes/videos.js';
import {webhookRoutes} from './routes/webhooks.js';
import {UploadService} from './services/upload-service.js';
import type {StorageProvider} from './storage/storage-provider.js';

export interface AppDeps {
  env: Env;
  prisma: PrismaClient;
  storage: StorageProvider;
  pipeline: Pipeline;
  liveHub: LiveHub;
  limiter: RateLimiter;
  log?: Logger;
  metrics?: Metrics;
  videoOptions?: VideoRepositoryOptions;
}

export function createApp({
  env,
  prisma,
  storage,
  pipeline,
  liveHub,
  limiter,
  videoOptions,
  log = createLogger('api', env.NODE_ENV === 'test' ? 'silent' : undefined),
  metrics = createMetrics('api'),
}: AppDeps): Express {
  const app = express();
  const apiMetrics = createApiMetrics(metrics, pipeline, liveHub);

  const users = new UserRepository(prisma);
  const apiKeys = new ApiKeyRepository(prisma);
  const videos = new VideoRepository(prisma, videoOptions);
  const webhooks = new WebhookRepository(prisma);

  const uploads = new UploadService(videos, storage, {
    maxUploadBytes: env.MAX_UPLOAD_BYTES,
    beforeCreate: async (userId) => {
      const hourly = await limiter.hit(`uploads:${userId}`, env.UPLOADS_PER_HOUR, 3600);
      if (!hourly.allowed) {
        apiMetrics.uploads.inc({outcome: 'rejected'});
        throw new TooManyRequestsError(
          `Upload limit reached (${env.UPLOADS_PER_HOUR} per hour)`,
          hourly.retryAfterSec,
        );
      }
      if ((await videos.countActive(userId)) >= env.MAX_ACTIVE_VIDEOS) {
        throw new TooManyRequestsError(
          `${env.MAX_ACTIVE_VIDEOS} videos are already processing; try again when one finishes`,
          60,
        );
      }
    },
    onUploaded: async (video) => {
      await pipeline.enqueueProbe(video.id);
      await videos.addEvent(video.id, 'queue', 'Queued for probing');
      await pipeline.enqueueNotify(video.id, video.userId, 'video.uploaded');
      apiMetrics.uploads.inc({outcome: 'completed'});
    },
  });

  app.use(
    cors({
      origin: env.WEB_URL,
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(express.json({limit: '2mb'}));
  app.use(cookieParser());

  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
      if (route === '/metrics' || route === '/health') return;
      const seconds = (performance.now() - start) / 1000;
      apiMetrics.requests.inc({method: req.method, route, status: String(res.statusCode)});
      apiMetrics.duration.observe({method: req.method, route}, seconds);
      log.info(
        {method: req.method, path: req.path, route, status: res.statusCode, ms: Math.round(seconds * 1000)},
        'request',
      );
    });
    next();
  });

  app.use('/health', healthRoutes(prisma, storage, pipeline));

  app.get('/metrics', async (req, res) => {
    if (env.METRICS_TOKEN && req.header('Authorization') !== `Bearer ${env.METRICS_TOKEN}`) {
      res.status(401).end();
      return;
    }
    res.setHeader('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  const authMiddleware = loadAuth(users, apiKeys);
  app.use('/api/auth', authMiddleware, authRoutes(users, env.NODE_ENV === 'production'));

  app.use('/v1', authMiddleware);
  app.use('/v1/me', meRoutes());
  app.use('/v1/videos', videoRoutes(videos, uploads, storage, pipeline));
  app.use('/v1/live', liveRoutes(liveHub));
  app.use('/v1/api-keys', apiKeyRoutes(apiKeys));
  app.use(
    '/v1/webhooks',
    webhookRoutes(webhooks, pipeline, {requireHttps: env.NODE_ENV === 'production'}),
  );

  app.use(ADMIN_BASE_PATH, authMiddleware, adminRoutes(pipeline, env.ADMIN_EMAILS));

  app.use(notFoundHandler);
  app.use(errorHandler(log));

  return app;
}
