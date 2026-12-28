import {createBullBoard} from '@bull-board/api';
import {BullMQAdapter} from '@bull-board/api/bullMQAdapter';
import {ExpressAdapter} from '@bull-board/express';
import {Router} from 'express';

import {NotFoundError} from '../lib/errors.js';
import {QUEUE_NAMES} from '../queues/contracts.js';
import type {Pipeline} from '../queues/pipeline.js';

export const ADMIN_BASE_PATH = '/admin/queues';

export function adminRoutes(pipeline: Pipeline, adminEmails: string[]): Router {
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(ADMIN_BASE_PATH);
  createBullBoard({
    queues: QUEUE_NAMES.map((name) => new BullMQAdapter(pipeline.queue(name))),
    serverAdapter,
    options: {uiConfig: {boardTitle: 'Klip queues'}},
  });

  const allowed = new Set(adminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const router = Router();

  router.use((req, _res, next) => {
    const email = req.user?.email.toLowerCase();
    if (!email || !allowed.has(email)) throw new NotFoundError('Route not found');
    next();
  });

  router.use('/', serverAdapter.getRouter());
  return router;
}
