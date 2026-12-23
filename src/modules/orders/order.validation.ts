import { z } from 'zod';
import { isValidPhoneNumber } from '../../shared/validation.js';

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

const requiredAddressField = (label: string, max: number) =>
  z
    .string({ error: `${label} must be a string` })
    .trim()
    .min(1, { error: `${label} is required` })
    .max(max, { error: `${label} must be at most ${max} characters` });

const optionalAddressField = (label: string, max: number) =>
  z
    .string({ error: `${label} must be a string` })
    .trim()
    .max(max, { error: `${label} must be at most ${max} characters` })
    .optional();

const shippingAddressSchema = z
  .object({
    fullName: requiredAddressField('Full name', 80),
    phone: z
      .string({ error: 'Phone must be a string' })
      .trim()
      .min(1, { error: 'Phone is required' })
      .refine(isValidPhoneNumber, {
        error: 'Phone must contain 7-15 digits and only digits, +, spaces or hyphens',
      }),
    line1: requiredAddressField('Address line 1', 200),
    city: requiredAddressField('City', 100),
    area: optionalAddressField('Area', 100),
    postalCode: optionalAddressField('Postal code', 20),
    notes: optionalAddressField('Notes', 500),
  })
  .strict();

export const orderIdParamsSchema = z.object({ id: objectIdSchema });

export const createOrderSchema = z
  .object({
    listingId: objectIdSchema,
    shippingAddress: shippingAddressSchema,
  })
  .strict();

export const cancelOrderBodySchema = z
  .object({
    reason: z
      .string({ error: 'Reason must be a string' })
      .trim()
      .min(1, { error: 'Reason cannot be empty' })
      .max(500, { error: 'Reason must be at most 500 characters' })
      .optional(),
  })
  .strict();

export const shipOrderBodySchema = z
  .object({
    note: z
      .string({ error: 'Note must be a string' })
      .trim()
      .min(1, { error: 'Note cannot be empty' })
      .max(500, { error: 'Note must be at most 500 characters' })
      .optional(),
  })
  .strict();

const orderStatusSchema = z.enum([
  'pending',
  'confirmed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
]);
const orderPaymentStatusSchema = z.enum(['unpaid', 'paid', 'failed', 'refunded']);
const orderSortSchema = z.enum(['newest', 'oldest']);
const pageSchema = boundedIntQuerySchema(1, 1, Number.MAX_SAFE_INTEGER);
const limitSchema = boundedIntQuerySchema(20, 1, 100);
const shortQueryStringSchema = z
  .string({ error: 'Query parameter must be a string' })
  .trim()
  .max(100, { error: 'Query parameter must be at most 100 characters' });

export const listBuyerOrdersQuerySchema = z
  .object({
    status: orderStatusSchema.optional(),
    paymentStatus: orderPaymentStatusSchema.optional(),
    sort: orderSortSchema.default('newest'),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export const listSellerOrdersQuerySchema = z
  .object({
    status: orderStatusSchema.optional(),
    paymentStatus: orderPaymentStatusSchema.optional(),
    q: shortQueryStringSchema.optional(),
    sort: orderSortSchema.default('newest'),
    page: pageSchema,
    limit: limitSchema,
  })
  .strict();

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CancelOrderBodyInput = z.infer<typeof cancelOrderBodySchema>;
export type ShipOrderBodyInput = z.infer<typeof shipOrderBodySchema>;
export type ListBuyerOrdersQueryInput = z.infer<typeof listBuyerOrdersQuerySchema>;
export type ListSellerOrdersQueryInput = z.infer<typeof listSellerOrdersQuerySchema>;
