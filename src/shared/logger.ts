import pino from 'pino';
import { env } from '../config/env.js';

const isDevelopment = env.NODE_ENV === 'development';

/**
 * Structured logger with redaction of credentials, tokens and private document
 * references (see security rules SEC-LOG-02). Errors must never be logged with
 * unsanitised request bodies or secret values.
 */
export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : isDevelopment ? 'debug' : 'info',
  ...(isDevelopment
    ? {
        transport: {
          target: 'pino-pretty',
          options: { colorize: true, translateTime: 'SYS:standard', ignore: 'pid,hostname' },
        },
      }
    : {}),
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'res.headers["set-cookie"]',
      'password',
      'token',
      'secret',
      '*.password',
      '*.token',
      '*.secret',
      '*.apiKey',
      '*.api_key',
      '*.authorization',
      '*.cookie',
      '*.signature',
      '*.nidOrDocument',
      '*.gatewayResponse',
      '*.public_id',
      'GEMINI_API_KEY',
      'CLOUDINARY_API_SECRET',
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
      'SSLCZ_STORE_PASSWORD',
      'BETTER_AUTH_SECRET',
    ],
    censor: '[redacted]',
  },
});
