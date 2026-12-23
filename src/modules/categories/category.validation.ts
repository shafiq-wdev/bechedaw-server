import { z } from 'zod';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const categoryIdParamsSchema = z.object({
  id: z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier'),
});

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

const descriptionSchema = z
  .string({ error: 'Description must be a string' })
  .trim()
  .min(1, { error: 'Description cannot be empty' })
  .max(2000, { error: 'Description must be at most 2000 characters' });

const imageSchema = z
  .string({ error: 'Image must be a string' })
  .trim()
  .min(1, { error: 'Image URL cannot be empty' })
  .max(2048, { error: 'Image URL must be at most 2048 characters' })
  .refine(isHttpUrl, { error: 'Image must be a valid http(s) URL' });

export const createCategorySchema = z
  .object({
    name: nameSchema,
    description: descriptionSchema.optional(),
    image: imageSchema.optional(),
    isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
  })
  .strict();

function hasAtLeastOneDefinedField(value: Record<string, unknown>): boolean {
  return Object.values(value).some((field) => field !== undefined);
}

export const updateCategorySchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
    image: imageSchema.nullable().optional(),
    isActive: z.boolean({ error: 'isActive must be a boolean' }).optional(),
  })
  .strict()
  .refine(hasAtLeastOneDefinedField, { message: 'Provide at least one field to update' });

export const listCategoriesQuerySchema = z
  .object({
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type ListCategoriesQueryInput = z.infer<typeof listCategoriesQuerySchema>;
