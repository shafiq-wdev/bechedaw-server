import { z } from 'zod';
import { Types } from 'mongoose';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const objectIdSchema = z.string().regex(OBJECT_ID_PATTERN, 'Invalid identifier');

export const initiatePaymentSchema = z
  .object({
    orderId: objectIdSchema,
    method: z.string().trim().min(1, 'Method is required'),
    currency: z
      .string()
      .trim()
      .uppercase()
      .regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code')
      .optional()
      .default('USD'),
  })
  .strict();

export const paymentIdParamsSchema = z.object({
  id: objectIdSchema,
});

export const orderIdQuerySchema = z.object({
  orderId: objectIdSchema,
}).strict();