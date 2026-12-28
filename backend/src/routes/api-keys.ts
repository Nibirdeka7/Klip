import {Router} from 'express';

import type {ApiKeyRepository} from '../db/repositories/api-key-repository.js';
import {toApiKeySummary} from '../lib/dto.js';
import {NotFoundError, UnauthorizedError} from '../lib/errors.js';
import {createApiKeySchema, parseBody} from '../lib/validation.js';
import {requireSession} from '../middleware/auth.js';

export function apiKeyRoutes(keys: ApiKeyRepository): Router {
  const router = Router();

  const getUserId = (req: Express.Request): string => {
    if (!req.user) throw new UnauthorizedError();
    return req.user.id;
  };

  router.use(requireSession);

  router.get('/', async (req, res) => {
    const list = await keys.listByUser(getUserId(req));
    res.json({apiKeys: list.map(toApiKeySummary)});
  });

  router.post('/', async (req, res) => {
    const {name} = parseBody(req.body, createApiKeySchema);
    const {key, apiKey} = await keys.create(getUserId(req), name);
    res.status(201).json({...toApiKeySummary(apiKey), key});
  });

  router.delete('/:id', async (req, res) => {
    const revoked = await keys.revoke(String(req.params.id), getUserId(req));
    if (!revoked) throw new NotFoundError('API key not found');
    res.status(204).end();
  });

  return router;
}
