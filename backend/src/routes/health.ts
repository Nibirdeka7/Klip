import type {PrismaClient} from '@prisma/client';
import {Router} from 'express';

import {isDatabaseUp} from '../db/prisma.js';
import type {Pipeline} from '../queues/pipeline.js';
import type {StorageProvider} from '../storage/storage-provider.js';

export const API_VERSION = '1.0.0';

const status = (up: boolean) => (up ? 'ok' : 'down') as 'ok' | 'down';

export function healthRoutes(
  prisma: PrismaClient,
  storage: StorageProvider,
  pipeline: Pipeline,
): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const [database, store, redis] = await Promise.all([
      isDatabaseUp(prisma),
      storage.isAvailable(),
      pipeline.isAvailable(),
    ]);
    const ok = database && store && redis;
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      version: API_VERSION,
      checks: {
        database: status(database),
        storage: status(store),
        redis: status(redis),
      },
    });
  });
  return router;
}
