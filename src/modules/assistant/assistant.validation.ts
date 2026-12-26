import { z } from 'zod';

export const ASSISTANT_MESSAGE_MAX_LENGTH = 1000;
export const ASSISTANT_REPLY_MAX_LENGTH = 4000;

/** Strict request body for `POST /api/v1/assistant/chat` (stateless, no unknown keys). */
export const assistantChatSchema = z
  .object({
    message: z
      .string({ error: 'Message must be a string' })
      .trim()
      .min(1, { error: 'Message cannot be empty' })
      .max(ASSISTANT_MESSAGE_MAX_LENGTH, {
        error: `Message must be at most ${ASSISTANT_MESSAGE_MAX_LENGTH} characters`,
      }),
  })
  .strict();

export type AssistantChatInput = z.infer<typeof assistantChatSchema>;

const nonNegativePriceSchema = z
  .number({ error: 'Price must be a number' })
  .refine((value) => Number.isFinite(value) && value >= 0, {
    error: 'Price must be a finite non-negative number',
  });

/**
 * Whitelisted, bounded arguments for the model-callable `searchListings` tool.
 * Unknown keys and out-of-range values are rejected before any database query.
 */
export const assistantSearchToolArgsSchema = z
  .object({
    q: z
      .string({ error: 'q must be a string' })
      .trim()
      .min(1, { error: 'q cannot be empty' })
      .max(100, { error: 'q must be at most 100 characters' })
      .optional(),
    category: z
      .string({ error: 'category must be a string' })
      .trim()
      .min(1, { error: 'category cannot be empty' })
      .max(80, { error: 'category must be at most 80 characters' })
      .optional(),
    minPrice: nonNegativePriceSchema.optional(),
    maxPrice: nonNegativePriceSchema.optional(),
    condition: z.enum(['new', 'like-new', 'used', 'refurbished']).optional(),
    location: z
      .string({ error: 'location must be a string' })
      .trim()
      .min(1, { error: 'location cannot be empty' })
      .max(100, { error: 'location must be at most 100 characters' })
      .optional(),
    sort: z.enum(['newest', 'price_asc', 'price_desc', 'popular']).optional(),
    limit: z.number().int().min(1).max(8).optional(),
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

export type AssistantSearchToolArgs = z.infer<typeof assistantSearchToolArgsSchema>;
