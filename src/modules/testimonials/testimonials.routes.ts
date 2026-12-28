import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { listTestimonialsHandler } from './testimonials.controller.js';

export function createTestimonialsRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.get(
    '/testimonials',
    optionalAuthenticate(authenticate),
    listTestimonialsHandler,
  );

  return router;
}

function optionalAuthenticate(authenticate: RequestHandler): RequestHandler {
  return (req, res, next) => {
    if (req.headers.authorization === undefined) {
      next();
      return;
    }
    try {
      authenticate(req, res, (error?: unknown) => {
        if (error instanceof Error && 'statusCode' in error && (error.statusCode === 401 || error.statusCode === 403)) {
          next();
          return;
        }
        if (error instanceof Error) {
          next(error);
          return;
        }
        next();
      });
    } catch (error) {
      next(error);
    }
  };
}