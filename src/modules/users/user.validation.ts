import { z } from 'zod';
import { isValidPhoneNumber } from '../../shared/validation.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier');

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

const nameSchema = z
  .string({ error: 'Name must be a string' })
  .trim()
  .min(2, { error: 'Name must be at least 2 characters' })
  .max(80, { error: 'Name must be at most 80 characters' });

const profileImageSchema = z
  .string({ error: 'Profile image URL must be a string' })
  .trim()
  .min(1, { error: 'Profile image URL cannot be empty' })
  .max(2048, { error: 'Profile image URL must be at most 2048 characters' })
  .refine(isHttpUrl, { error: 'Profile image must be a valid http(s) URL' });

const phoneSchema = z
  .string({ error: 'Phone number must be a string' })
  .trim()
  .refine(isValidPhoneNumber, { error: 'Phone number must contain 7-15 digits' });

const addressSchema = z
  .string({ error: 'Address must be a string' })
  .trim()
  .min(1, { error: 'Address cannot be empty' })
  .max(500, { error: 'Address must be at most 500 characters' });

const businessNameSchema = z
  .string({ error: 'Business name must be a string' })
  .trim()
  .min(2, { error: 'Business name must be at least 2 characters' })
  .max(100, { error: 'Business name must be at most 100 characters' });

const businessDescriptionSchema = z
  .string({ error: 'Business description must be a string' })
  .trim()
  .min(1, { error: 'Business description cannot be empty' })
  .max(2000, { error: 'Business description must be at most 2000 characters' });

function hasAtLeastOneDefinedField(value: Record<string, unknown>): boolean {
  return Object.values(value).some((field) => field !== undefined);
}

export const updateMyProfileSchema = z
  .object({
    name: nameSchema.optional(),
    profileImage: profileImageSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    address: addressSchema.nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneDefinedField, { message: 'Provide at least one profile field to update' });

export const updateSellerProfileSchema = z
  .object({
    businessName: businessNameSchema.nullable().optional(),
    businessDescription: businessDescriptionSchema.nullable().optional(),
    phone: phoneSchema.nullable().optional(),
    profileImage: profileImageSchema.nullable().optional(),
    address: addressSchema.nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneDefinedField, { message: 'Provide at least one profile field to update' });

const pageSchema = z.coerce.number().int().min(1).default(1);
const adminLimitSchema = z.coerce.number().int().min(1).max(100).default(20);

export const listAdminUsersQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    page: pageSchema,
    limit: adminLimitSchema,
    sort: z.enum(['newest', 'oldest', 'name']).default('newest'),
  })
  .strict();

export const adminUserDetailQuerySchema = z
  .object({
    ordersPage: z.coerce.number().int().min(1).default(1),
    ordersLimit: adminLimitSchema,
  })
  .strict();

export const userIdParamsSchema = z.object({ id: objectIdSchema });

export const banUserBodySchema = z
  .object({
    banned: z.boolean({ error: 'banned must be a boolean' }),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const promoteUserBodySchema = z
  .object({
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export type UpdateMyProfileInput = z.infer<typeof updateMyProfileSchema>;
export type UpdateSellerProfileInput = z.infer<typeof updateSellerProfileSchema>;
export type ListAdminUsersQueryInput = z.infer<typeof listAdminUsersQuerySchema>;
export type AdminUserDetailQueryInput = z.infer<typeof adminUserDetailQuerySchema>;
export type BanUserBodyInput = z.infer<typeof banUserBodySchema>;
export type PromoteUserBodyInput = z.infer<typeof promoteUserBodySchema>;
