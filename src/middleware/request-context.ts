import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { RequestHandler } from 'express';
import { REQUEST_ID_HEADER, REQUEST_ID_MAX_LENGTH } from '../config/constants.js';

const REQUEST_ID_PATTERN = new RegExp(`^[A-Za-z0-9._:-]{1,${REQUEST_ID_MAX_LENGTH}}$`);

const requestIds = new WeakMap<IncomingMessage, string>();

function resolveRequestId(req: IncomingMessage): string {
  const header = req.headers['x-request-id'];
  if (typeof header === 'string' && REQUEST_ID_PATTERN.test(header)) {
    return header;
  }
  return randomUUID();
}

/**
 * Assign a request id before logging and body parsing run.
 * A bounded, format-validated inbound `X-Request-Id` is reused; anything else is replaced with a UUID.
 */
export const assignRequestId: RequestHandler = (req, _res, next) => {
  requestIds.set(req, resolveRequestId(req));
  next();
};

/** Return the request id, generating one if the middleware chain was skipped (for example in tests). */
export function getRequestId(req: IncomingMessage): string {
  const existing = requestIds.get(req);
  if (existing !== undefined) {
    return existing;
  }
  const created = resolveRequestId(req);
  requestIds.set(req, created);
  return created;
}

/** Expose the request id on the response header for clients and support correlation. */
export const exposeRequestId: RequestHandler = (req, res, next) => {
  res.setHeader(REQUEST_ID_HEADER, getRequestId(req));
  next();
};
