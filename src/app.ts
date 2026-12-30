import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { BODY_LIMIT, CORS_MAX_AGE_SECONDS, REQUEST_ID_HEADER } from './config/constants.js';
import { env } from './config/env.js';
import { logger } from './shared/logger.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { assignRequestId, exposeRequestId, getRequestId } from './middleware/request-context.js';
import { healthRouter } from './modules/health/health.routes.js';
import { apiRouter } from './routes/index.js';

export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  // Behind a single reverse proxy in production; direct connections in local development.
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);

  // 1. Request id + structured logging run before any body parsing so malformed bodies keep the same id.
  app.use(assignRequestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => getRequestId(req),
      autoLogging: env.NODE_ENV !== 'test',
      // Log only safe request/response metadata — never headers, cookies, query bodies or full payloads.
      serializers: {
        req(req: { id?: unknown; method?: string; url?: string; remoteAddress?: string }) {
          return {
            id: req.id,
            method: req.method,
            url: req.url,
            remoteAddress: req.remoteAddress,
          };
        },
        res(res: { statusCode?: number }) {
          return { statusCode: res.statusCode };
        },
      },
    }),
  );
  app.use(exposeRequestId);

  // 2. Security headers and strict CORS (Bearer auth, no cookies cross-origin).
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGINS,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', REQUEST_ID_HEADER],
      exposedHeaders: [REQUEST_ID_HEADER],
      credentials: false,
      maxAge: CORS_MAX_AGE_SECONDS,
      optionsSuccessStatus: 204,
    }),
  );

  // 3. Payment provider callbacks/returns that need raw/exact request bodies mount here (before global parsers).
  // Stripe sends signed webhook payloads; capture raw body for signature verification.
  app.post(
    '/api/v1/payments/callback/:provider',
    express.text({ type: '*/*', limit: BODY_LIMIT }),
    (req, res, next) => {
      import('./modules/payments/payment.controller.js')
        .then((m) => m.default.callback(req, res))
        .catch(next);
    },
  );
  app.post(
    '/api/v1/payments/return/:provider',
    express.text({ type: '*/*', limit: BODY_LIMIT }),
    (req, res, next) => {
      import('./modules/payments/payment.controller.js')
        .then((m) => m.default.returnFromGateway(req, res))
        .catch(next);
    },
  );
  app.get('/api/v1/payments/return/:provider', (req, res, next) => {
    import('./modules/payments/payment.controller.js')
      .then((m) => m.default.returnFromGateway(req, res))
      .catch(next);
  });

  // 4. Global body parsers.
  app.use(express.json({ limit: BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: BODY_LIMIT }));

  // 5. Routes.
  app.use('/health', healthRouter);
  app.use('/api/v1', apiRouter);

  // 6. Not-found → central error handler.
  app.use(notFound);
  app.use(errorHandler);

  return app;
}
