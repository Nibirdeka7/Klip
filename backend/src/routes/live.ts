import {Router} from 'express';

import {UnauthorizedError} from '../lib/errors.js';
import {requireUser} from '../middleware/auth.js';
import type {LiveHub} from '../queues/live.js';

export function liveRoutes(hub: LiveHub, {heartbeatMs = 15_000} = {}): Router {
  const router = Router();

  router.get('/', requireUser, async (req, res) => {
    if (!req.user) throw new UnauthorizedError();
    const userId = req.user.id;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let id = 0;
    const writeEvent = (event: string, data: string, eventId?: string) => {
      if (eventId) res.write(`id: ${eventId}\n`);
      res.write(`event: ${event}\n`);
      res.write(`data: ${data}\n\n`);
    };

    const unsubscribe = await hub.subscribe(userId, (update) => {
      writeEvent('video', JSON.stringify(update), String(++id));
    });

    writeEvent('ready', '{}');
    const heartbeat = setInterval(() => {
      res.write(': ping\n\n');
    }, heartbeatMs);

    req.on('close', () => {
      clearInterval(heartbeat);
      void unsubscribe();
    });
  });

  return router;
}
