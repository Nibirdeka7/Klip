import type {NextFunction, Request, Response} from 'express';

import type {Logger} from '../config/logger.js';
import {AppError, TooManyRequestsError, type ErrorBody} from '../lib/errors.js';

export function notFoundHandler(_req: Request, res: Response): void {
  const body: ErrorBody = {error: {code: 'not_found', message: 'Route not found'}};
  res.status(404).json(body);
}

export function errorHandler(log: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (err instanceof TooManyRequestsError && err.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    if (err instanceof AppError) {
      const body: ErrorBody = {error: {code: err.code, message: err.message}};
      res.status(err.status).json(body);
      return;
    }
    log.error({err, path: req.path}, 'unhandled error');
    const body: ErrorBody = {error: {code: 'internal', message: 'Something went wrong'}};
    res.status(500).json(body);
  };
}
