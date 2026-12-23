import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../shared/errors.js';

export interface RequestValidation {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}

export interface ValidationSchemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
}

/**
 * Parse request params/query/body through strict Zod schemas and expose the
 * typed result on `req.validated`. Malformed route ids map to `400 INVALID_ID`;
 * query/body validation failures become `422 VALIDATION_ERROR` in the central
 * error handler.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    try {
      const validated: RequestValidation = {};

      if (schemas.params !== undefined) {
        const result = schemas.params.safeParse(req.params);
        if (!result.success) {
          throw new AppError(400, 'INVALID_ID', 'Invalid identifier');
        }
        validated.params = result.data;
      }

      if (schemas.query !== undefined) {
        validated.query = schemas.query.parse(req.query);
      }

      if (schemas.body !== undefined) {
        validated.body = schemas.body.parse(req.body === undefined ? {} : req.body);
      }

      req.validated = validated;
      next();
    } catch (error) {
      next(error);
    }
  };
}
