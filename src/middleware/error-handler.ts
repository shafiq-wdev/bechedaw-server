import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { errorEnvelope, type ErrorDetail } from '../shared/envelope.js';
import { AppError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import { getRequestId } from './request-context.js';

interface ErrorSpec {
  status: number;
  code: string;
  message: string;
  details?: ErrorDetail[];
}

interface BodyParserErrorInfo {
  type?: string;
  status?: number;
}

function readBodyParserErrorInfo(error: unknown): BodyParserErrorInfo {
  if (typeof error !== 'object' || error === null) {
    return {};
  }
  const info: BodyParserErrorInfo = {};
  if ('type' in error && typeof error.type === 'string') {
    info.type = error.type;
  }
  if ('status' in error && typeof error.status === 'number') {
    info.status = error.status;
  }
  return info;
}

/** Map body-parser failures (malformed JSON, oversized or unsupported payloads) to contract error codes. */
function bodyParserErrorSpec(error: unknown): ErrorSpec | undefined {
  const { type, status } = readBodyParserErrorInfo(error);

  if (type === 'entity.too.large' || status === 413) {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request payload is too large' };
  }
  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    return {
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Unsupported request media type',
    };
  }
  if (type === 'entity.parse.failed' || (error instanceof SyntaxError && status === 400)) {
    return { status: 400, code: 'BAD_REQUEST', message: 'Malformed request body' };
  }
  if (type === 'request.aborted' || type === 'request.size.invalid') {
    return { status: 400, code: 'BAD_REQUEST', message: 'Invalid request body' };
  }
  return undefined;
}

function zodErrorSpec(error: ZodError): ErrorSpec {
  const details: ErrorDetail[] = error.issues.map((issue) => ({
    field: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }));
  return { status: 422, code: 'VALIDATION_ERROR', message: 'Request validation failed', details };
}

/**
 * Central error handler: every thrown/forwarded error becomes the canonical error envelope
 * `{ success: false, error: { code, message, details? }, requestId }`.
 * Stacks and internal details are logged server-side only and never sent to clients.
 */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next): void => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const requestId = getRequestId(req);
  let spec: ErrorSpec;
  let unhandled = false;

  if (error instanceof AppError) {
    spec = {
      status: error.statusCode,
      code: error.code,
      message: error.message,
      ...(error.details !== undefined ? { details: error.details } : {}),
    };
  } else if (error instanceof ZodError) {
    spec = zodErrorSpec(error);
  } else {
    const parserSpec = bodyParserErrorSpec(error);
    if (parserSpec) {
      spec = parserSpec;
    } else {
      unhandled = true;
      spec = { status: 500, code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' };
    }
  }

  if (unhandled || spec.status >= 500) {
    logger.error({ err: error, requestId, status: spec.status, code: spec.code }, 'Request failed');
  }

  res.setHeader('Cache-Control', 'no-store');
  res.status(spec.status).json(errorEnvelope(spec.code, spec.message, requestId, spec.details));
};
