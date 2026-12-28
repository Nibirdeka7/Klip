import type {User} from '@prisma/client';
import type {NextFunction, Request, Response} from 'express';

import type {ApiKeyRepository} from '../db/repositories/api-key-repository.js';
import type {UserRepository} from '../db/repositories/user-repository.js';
import {UnauthorizedError} from '../lib/errors.js';

export const SESSION_COOKIE = 'klip_session';

declare global {
  namespace Express {
    interface Request {
      user: User | null;
      sessionToken: string | null;
      apiKeyId: string | null;
    }
  }
}

export function loadAuth(users: UserRepository, apiKeys: ApiKeyRepository) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    req.user = null;
    req.sessionToken = null;
    req.apiKeyId = null;

    const header = req.header('Authorization');
    if (header?.startsWith('Bearer ')) {
      const token = header.slice(7).trim();
      const key = await apiKeys.verify(token);
      if (!key) throw new UnauthorizedError('Invalid or revoked API key');
      const user = await users.findById(key.userId);
      if (!user) throw new UnauthorizedError('Invalid or revoked API key');
      void apiKeys.touch(key.id).catch(() => undefined);
      req.user = user;
      req.apiKeyId = key.id;
      next();
      return;
    }

    const cookieToken = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (cookieToken) {
      const found = await users.findSessionWithUser(cookieToken);
      if (found) {
        req.user = found.user;
        req.sessionToken = found.session.token;
      }
    }
    next();
  };
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw new UnauthorizedError();
  next();
}

export function requireSession(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw new UnauthorizedError();
  if (req.apiKeyId) throw new UnauthorizedError('Sign in to manage this');
  next();
}
