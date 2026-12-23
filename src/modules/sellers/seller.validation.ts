import { z } from 'zod';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier');

function isOpaqueDocumentReference(value: string): boolean {
  return (
    value.length > 0 && !/\s/.test(value) && !value.includes('://') && !/^https?:\/\//i.test(value)
  );
}

export const submitSellerApplicationSchema = z
  .object({
    businessName: z
      .string({ error: 'Business name must be a string' })
      .trim()
      .min(2, { error: 'Business name must be at least 2 characters' })
      .max(100, { error: 'Business name must be at most 100 characters' }),
    businessDescription: z
      .string({ error: 'Business description must be a string' })
      .trim()
      .min(20, { error: 'Business description must be at least 20 characters' })
      .max(2000, { error: 'Business description must be at most 2000 characters' }),
    nidOrDocument: z
      .string({ error: 'Document reference must be a string' })
      .trim()
      .min(1, { error: 'Document reference is required' })
      .refine(isOpaqueDocumentReference, {
        error: 'Document reference must be an opaque private document reference, not a URL',
      }),
  })
  .strict();

const pageSchema = z.coerce.number().int().min(1).default(1);
const adminLimitSchema = z.coerce.number().int().min(1).max(100).default(20);

export const listAdminApplicationsQuerySchema = z
  .object({
    status: z.enum(['pending', 'approved', 'rejected']).optional(),
    q: z.string().trim().max(100).optional(),
    page: pageSchema,
    limit: adminLimitSchema,
    sort: z.enum(['newest', 'oldest']).default('newest'),
  })
  .strict();

export const rejectApplicationBodySchema = z
  .object({
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const applicationIdParamsSchema = z.object({ id: objectIdSchema });

export const listAdminSellersQuerySchema = z
  .object({
    sellerStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
    q: z.string().trim().max(100).optional(),
    page: pageSchema,
    limit: adminLimitSchema,
    sort: z.enum(['newest', 'oldest', 'name']).default('newest'),
  })
  .strict();

export const sellerIdParamsSchema = z.object({ id: objectIdSchema });

export const adminSellerDetailQuerySchema = z
  .object({
    listingsPage: z.coerce.number().int().min(1).default(1),
    salesPage: z.coerce.number().int().min(1).default(1),
  })
  .strict();

export const banSellerBodySchema = z
  .object({
    banned: z.boolean({ error: 'banned must be a boolean' }),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export type SubmitSellerApplicationInput = z.infer<typeof submitSellerApplicationSchema>;
export type ListAdminApplicationsQueryInput = z.infer<typeof listAdminApplicationsQuerySchema>;
export type RejectApplicationBodyInput = z.infer<typeof rejectApplicationBodySchema>;
export type ListAdminSellersQueryInput = z.infer<typeof listAdminSellersQuerySchema>;
export type AdminSellerDetailQueryInput = z.infer<typeof adminSellerDetailQuerySchema>;
export type BanSellerBodyInput = z.infer<typeof banSellerBodySchema>;
