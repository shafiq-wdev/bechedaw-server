import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createAiProvider } from '../../ai/index.js';
import type { AIProvider } from '../../ai/ai-provider.types.js';
import { env } from '../../config/env.js';
import { getRequestId } from '../../middleware/request-context.js';
import { validate } from '../../middleware/validate.js';
import { errorEnvelope } from '../../shared/envelope.js';
import { AppError } from '../../shared/errors.js';
import { createAssistantChatHandler } from './assistant.controller.js';
import { assistantChatSchema } from './assistant.validation.js';

/** Dedicated smaller body limit for the assistant route (well under the 1 MB global limit). */
export const ASSISTANT_BODY_LIMIT_BYTES = 16 * 1024;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_RATE_LIMIT_MAX = 20;

export interface AssistantRouterOptions {
  /**
   * Provider override (tests/future adapters). Pass `null` to simulate an
   * unconfigured assistant. Omit to resolve the configured provider lazily.
   */
  readonly provider?: AIProvider | null;
  readonly rateLimit?: {
    readonly windowMs?: number;
    readonly max?: number;
  };
}

function createBodyLimitGuard(maxBytes: number): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers['content-length'];
    if (typeof header === 'string') {
      const length = Number(header);
      if (Number.isFinite(length) && length > maxBytes) {
        next(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request payload is too large'));
        return;
      }
    }
    next();
  };
}

/**
 * Assistant routes (`POST /api/v1/assistant/chat`, stateless by default).
 * Applies a small body cap, IP rate limiting with a contract-compliant
 * `429 RATE_LIMITED` envelope, strict input validation, then the controller.
 */
export function createAssistantRouter(options: AssistantRouterOptions = {}): Router {
  const router = Router();
  const provider = options.provider !== undefined ? options.provider : createAiProvider(env);

  const windowMs =
    options.rateLimit?.windowMs ?? env.RATE_LIMIT_WINDOW_MS ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
  const max = options.rateLimit?.max ?? DEFAULT_RATE_LIMIT_MAX;
  const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  const limiter = rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res
        .status(429)
        .json(
          errorEnvelope(
            'RATE_LIMITED',
            'Too many assistant requests. Please try again later.',
            getRequestId(req),
          ),
        );
    },
  });

  router.post(
    '/assistant/chat',
    createBodyLimitGuard(ASSISTANT_BODY_LIMIT_BYTES),
    limiter,
    validate({ body: assistantChatSchema }),
    createAssistantChatHandler(provider),
  );

  return router;
}
