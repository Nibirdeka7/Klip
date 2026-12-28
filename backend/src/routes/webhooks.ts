import {Router} from 'express';

import type {WebhookRepository} from '../db/repositories/webhook-repository.js';
import {toWebhookDeliverySummary, toWebhookSummary} from '../lib/dto.js';
import {NotFoundError, UnauthorizedError, ValidationError} from '../lib/errors.js';
import {createWebhookSchema, parseBody, updateWebhookSchema} from '../lib/validation.js';
import {requireSession} from '../middleware/auth.js';
import type {Pipeline} from '../queues/pipeline.js';

export function webhookRoutes(
  webhooks: WebhookRepository,
  pipeline: Pipeline,
  {requireHttps}: {requireHttps: boolean},
): Router {
  const router = Router();

  const getUserId = (req: Express.Request): string => {
    if (!req.user) throw new UnauthorizedError();
    return req.user.id;
  };

  const checkUrl = (url: string | undefined) => {
    if (url && requireHttps && !url.startsWith('https://')) {
      throw new ValidationError('Webhook URLs must use https');
    }
  };

  const own = async (id: string, userId: string) => {
    const hook = await webhooks.findForUser(id, userId);
    if (!hook) throw new NotFoundError('Webhook not found');
    return hook;
  };

  router.use(requireSession);

  router.get('/', async (req, res) => {
    const list = await webhooks.listByUser(getUserId(req));
    res.json({webhooks: list.map(toWebhookSummary)});
  });

  router.post('/', async (req, res) => {
    const body = parseBody(req.body, createWebhookSchema);
    checkUrl(body.url);
    const hook = await webhooks.create({userId: getUserId(req), ...body});
    res.status(201).json({...toWebhookSummary(hook), secret: hook.secret});
  });

  router.patch('/:id', async (req, res) => {
    const hook = await own(String(req.params.id), getUserId(req));
    const body = parseBody(req.body, updateWebhookSchema);
    checkUrl(body.url);
    const updated = await webhooks.update(hook.id, body);
    res.json(toWebhookSummary(updated));
  });

  router.delete('/:id', async (req, res) => {
    const hook = await own(String(req.params.id), getUserId(req));
    await webhooks.delete(hook.id);
    res.status(204).end();
  });

  router.get('/:id/deliveries', async (req, res) => {
    const hook = await own(String(req.params.id), getUserId(req));
    const deliveries = await webhooks.listDeliveries(hook.id);
    res.json({deliveries: deliveries.map(toWebhookDeliverySummary)});
  });

  router.post('/:id/test', async (req, res) => {
    const hook = await own(String(req.params.id), getUserId(req));
    const [delivery] = await webhooks.createDeliveries([
      {
        webhookId: hook.id,
        videoId: null,
        event: 'webhook.test',
        payload: {message: 'Hello from Klip'},
      },
    ]);
    if (!delivery) throw new Error('Could not create test delivery');
    await pipeline.enqueueDeliveries([delivery.id]);
    res.status(202).json(toWebhookDeliverySummary(delivery));
  });

  return router;
}
