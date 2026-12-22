import type { RequestHandler } from 'express';
import { AppError } from '../shared/errors.js';

/** Forward unmatched routes to the central error handler so 404s use the canonical error envelope. */
export const notFound: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'Route not found'));
};
