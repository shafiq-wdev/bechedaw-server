import { z } from 'zod';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier');

function boundedIntQuerySchema(fallback: number, min: number, max: number) {
  return z.preprocess((value) => {
    if (value === undefined) {
      return fallback;
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
      return Number(value.trim());
    }
    return value;
  }, z.number().int().min(min).max(max));
}

function optionalBoundedIntQuerySchema(min: number, max: number) {
  return z.preprocess((value) => {
    if (value === undefined) {
      return undefined;
    }
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
      return Number(value.trim());
    }
    return value;
  }, z.number().int().min(min).max(max).optional());
}

const pageSchema = boundedIntQuerySchema(1, 1, Number.MAX_SAFE_INTEGER);
const limitSchema = boundedIntQuerySchema(20, 1, 100);
const sortSchema = z.enum(['newest', 'oldest']);
const shortQueryStringSchema = z
  .string({ error: 'Query parameter must be a string' })
  .trim()
  .max(100, { error: 'Query parameter must be at most 100 characters' });

const ratingSchema = z
  .number({ error: 'Rating must be a number' })
  .int({ error: 'Rating must be an integer' })
  .min(1, { error: 'Rating must be between 1 and 5' })
  .max(5, { error: 'Rating must be between 1 and 5' });

const commentSchema = z
  .string({ error: 'Comment must be a string' })
  .trim()
  .min(3, { error: 'Comment must be at least 3 characters' })
  .max(1000, { error: 'Comment must be at most 1000 characters' });

export const reviewIdParamsSchema = z.object({ id: objectIdSchema });

export const createReviewSchema = z
  .object({
    orderId: objectIdSchema,
    rating: ratingSchema,
    comment: commentSchema.optional(),
  })
  .strict();

export const listEntityReviewsQuerySchema = z
  .object({
    sort: sortSchema.default('newest'),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const listMyReviewsQuerySchema = z
  .object({
    sort: sortSchema.default('newest'),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const listAdminReviewsQuerySchema = z
  .object({
    sellerId: objectIdSchema.optional(),
    listingId: objectIdSchema.optional(),
    reviewerId: objectIdSchema.optional(),
    rating: optionalBoundedIntQuerySchema(1, 5),
    q: shortQueryStringSchema.optional(),
    sort: sortSchema.default('newest'),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type ListEntityReviewsQueryInput = z.infer<typeof listEntityReviewsQuerySchema>;
export type ListMyReviewsQueryInput = z.infer<typeof listMyReviewsQuerySchema>;
export type ListAdminReviewsQueryInput = z.infer<typeof listAdminReviewsQuerySchema>;
