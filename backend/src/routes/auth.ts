import {Router} from 'express';

import type {UserRepository} from '../db/repositories/user-repository.js';
import {toPublicUser} from '../lib/dto.js';
import {ConflictError, UnauthorizedError} from '../lib/errors.js';
import {hashPassword, verifyPassword} from '../lib/password.js';
import {parseBody, signInSchema, signUpSchema} from '../lib/validation.js';
import {SESSION_COOKIE} from '../middleware/auth.js';

const COOKIE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

export function authRoutes(users: UserRepository, isProduction: boolean): Router {
  const router = Router();

  const setCookie = (res: Parameters<Router['post']>[1] extends (...args: infer A) => unknown ? A[1] : never, token: string) => {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      path: '/',
      maxAge: COOKIE_MAX_AGE_MS,
    });
  };

  router.post('/sign-up', async (req, res) => {
    const input = parseBody(req.body, signUpSchema);
    const existing = await users.findByEmail(input.email);
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }
    const passwordHash = await hashPassword(input.password);
    const user = await users.createUser({
      name: input.name,
      email: input.email,
      passwordHash,
    });
    const session = await users.createSession(user.id, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent') ?? undefined,
    });
    setCookie(res, session.token);
    res.status(201).json({user: toPublicUser(user)});
  });

  router.post('/sign-in', async (req, res) => {
    const input = parseBody(req.body, signInSchema);
    const user = await users.findByEmail(input.email);
    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new UnauthorizedError('Invalid email or password');
    }
    const session = await users.createSession(user.id, {
      ipAddress: req.ip,
      userAgent: req.header('user-agent') ?? undefined,
    });
    setCookie(res, session.token);
    res.json({user: toPublicUser(user)});
  });

  router.post('/sign-out', async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (token) {
      await users.deleteSession(token);
    }
    res.clearCookie(SESSION_COOKIE, {path: '/'});
    res.status(204).end();
  });

  router.get('/session', (req, res) => {
    if (!req.user) {
      res.json({user: null});
      return;
    }
    res.json({user: toPublicUser(req.user)});
  });

  return router;
}
