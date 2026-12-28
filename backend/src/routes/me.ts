import {Router} from 'express';

import {toPublicUser} from '../lib/dto.js';
import {UnauthorizedError} from '../lib/errors.js';
import {requireUser} from '../middleware/auth.js';

export function meRoutes(): Router {
  const router = Router();
  router.get('/', requireUser, (req, res) => {
    if (!req.user) throw new UnauthorizedError();
    res.json(toPublicUser(req.user));
  });
  return router;
}
