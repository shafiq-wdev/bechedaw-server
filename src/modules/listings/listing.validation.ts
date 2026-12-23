import { z } from 'zod';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier');

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.length > 0 &&
      url.username.length === 0 &&
      url.password.length === 0
    );
  } catch {
    return false;
  }
}

const titleSchema = z
  .string({ error: 'Title must be a string' })
  .trim()
  .min(3, { error: 'Title must be at least 3 characters' })
  .max(120, { error: 'Title must be at most 120 characters' });

const descriptionSchema = z
  .string({ error: 'Description must be a string' })
  .trim()
  .min(10, { error: 'Description must be at least 10 characters' })
  .max(5000, { error: 'Description must be at most 5000 characters' });

const imageUrlSchema = z
  .string({ error: 'Image URL must be a string' })
  .trim()
  .min(1, { error: 'Image URL cannot be empty' })
  .max(2048, { error: 'Image URL must be at most 2048 characters' })
  .refine(isHttpUrl, { error: 'Image must be a valid http(s) URL' });

const imagesSchema = z.array(imageUrlSchema).min(1, { error: 'At least one image is required' });

const priceSchema = z
  .number({ error: 'Price must be a number' })
  .refine((value) => Number.isFinite(value) && value > 0, {
    error: 'Price must be a finite positive number',
  });

const categoryIdSchema = objectIdSchema;
const conditionSchema = z.enum(['new', 'like-new', 'used', 'refurbished'], {
  error: 'Condition must be one of: new, like-new, used, refurbished',
});
const locationSchema = z
  .string({ error: 'Location must be a string' })
  .trim()
  .min(2, { error: 'Location must be at least 2 characters' })
  .max(100, { error: 'Location must be at most 100 characters' });

export const listingIdParamsSchema = z.object({ id: objectIdSchema });

export const createListingSchema = z
  .object({
    title: titleSchema,
    description: descriptionSchema,
    images: imagesSchema,
    price: priceSchema,
    categoryId: categoryIdSchema,
    condition: conditionSchema,
    location: locationSchema,
  })
  .strict();

function hasAtLeastOneDefinedField(value: Record<string, unknown>): boolean {
  return Object.values(value).some((field) => field !== undefined);
}

export const updateListingSchema = z
  .object({
    title: titleSchema.optional(),
    description: descriptionSchema.optional(),
    images: imagesSchema.optional(),
    price: priceSchema.optional(),
    categoryId: categoryIdSchema.optional(),
    condition: conditionSchema.optional(),
    location: locationSchema.optional(),
  })
  .strict()
  .refine(hasAtLeastOneDefinedField, { message: 'Provide at least one field to update' });

export const rejectListingBodySchema = z
  .object({
    reason: z
      .string({ error: 'Reason must be a string' })
      .trim()
      .min(1, { error: 'Reason cannot be empty' })
      .max(500, { error: 'Reason must be at most 500 characters' })
      .optional(),
  })
  .strict();

export const featureListingBodySchema = z
  .object({
    isFeatured: z.boolean({ error: 'isFeatured must be a boolean' }),
  })
  .strict();

export const deleteListingBodySchema = z
  .object({
    reason: z
      .string({ error: 'Reason must be a string' })
      .trim()
      .min(1, { error: 'Reason cannot be empty' })
      .max(500, { error: 'Reason must be at most 500 characters' })
      .optional(),
  })
  .strict();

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

function optionalPriceQuerySchema() {
  return z.preprocess(
    (value) => {
      if (value === undefined) {
        return undefined;
      }
      if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
        return Number(value.trim());
      }
      return value;
    },
    z
      .number()
      .refine((value) => Number.isFinite(value) && value >= 0, {
        error: 'Price filter must be a non-negative number',
      })
      .optional(),
  );
}

const shortQueryStringSchema = z
  .string({ error: 'Query parameter must be a string' })
  .trim()
  .max(100, { error: 'Query parameter must be at most 100 characters' });

const publicSortSchema = z.enum(['newest', 'price_asc', 'price_desc', 'popular']);
const sellerSortSchema = z.enum(['newest', 'oldest', 'price_asc', 'price_desc', 'views']);
const listingStatusSchema = z.enum(['pending', 'approved', 'rejected', 'sold', 'active']);

export const listPublicListingsQuerySchema = z
  .object({
    q: shortQueryStringSchema.optional(),
    category: objectIdSchema.optional(),
    minPrice: optionalPriceQuerySchema(),
    maxPrice: optionalPriceQuerySchema(),
    condition: conditionSchema.optional(),
    location: shortQueryStringSchema.optional(),
    sort: publicSortSchema.default('newest'),
    page: boundedIntQuerySchema(1, 1, Number.MAX_SAFE_INTEGER),
    limit: boundedIntQuerySchema(12, 1, 50),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.minPrice !== undefined &&
      value.maxPrice !== undefined &&
      value.minPrice > value.maxPrice
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['minPrice'],
        message: 'minPrice must be less than or equal to maxPrice',
      });
    }
  });

export const listFeaturedListingsQuerySchema = z
  .object({
    limit: boundedIntQuerySchema(8, 1, 24),
  })
  .strict();

export const listSellerListingsQuerySchema = z
  .object({
    status: listingStatusSchema.optional(),
    q: shortQueryStringSchema.optional(),
    sort: sellerSortSchema.default('newest'),
    page: boundedIntQuerySchema(1, 1, Number.MAX_SAFE_INTEGER),
    limit: boundedIntQuerySchema(20, 1, 100),
  })
  .strict();

export const listAdminListingsQuerySchema = z
  .object({
    status: listingStatusSchema.optional(),
    categoryId: objectIdSchema.optional(),
    sellerId: objectIdSchema.optional(),
    q: shortQueryStringSchema.optional(),
    sort: sellerSortSchema.default('newest'),
    page: boundedIntQuerySchema(1, 1, Number.MAX_SAFE_INTEGER),
    limit: boundedIntQuerySchema(20, 1, 100),
  })
  .strict();

export type CreateListingInput = z.infer<typeof createListingSchema>;
export type UpdateListingInput = z.infer<typeof updateListingSchema>;
export type RejectListingBodyInput = z.infer<typeof rejectListingBodySchema>;
export type FeatureListingBodyInput = z.infer<typeof featureListingBodySchema>;
export type DeleteListingBodyInput = z.infer<typeof deleteListingBodySchema>;
export type ListPublicListingsQueryInput = z.infer<typeof listPublicListingsQuerySchema>;
export type ListFeaturedListingsQueryInput = z.infer<typeof listFeaturedListingsQuerySchema>;
export type ListSellerListingsQueryInput = z.infer<typeof listSellerListingsQuerySchema>;
export type ListAdminListingsQueryInput = z.infer<typeof listAdminListingsQuerySchema>;
