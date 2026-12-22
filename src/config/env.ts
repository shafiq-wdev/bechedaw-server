import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv({ quiet: true });

/** Treat empty env values (e.g. `KEY=` in `.env`) as "not provided" for optional variables. */
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);

const nonEmptyString = z.string().trim().min(1);

function isHttpOrigin(value: string): boolean {
  if (value === '*') {
    return false;
  }
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
}

const httpOrigin = z.string().trim().refine(isHttpOrigin, {
  message: 'Must be an http(s) origin with no path, query, or trailing slash',
});

const optionalString = z.preprocess(emptyToUndefined, nonEmptyString.optional());
const optionalBoolean = z.preprocess(
  emptyToUndefined,
  z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
);
const optionalPositiveInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().positive().optional(),
);

const clientOrigins = z
  .string()
  .trim()
  .min(1)
  .transform((value) => value.split(',').map((origin) => origin.trim()))
  .pipe(z.array(httpOrigin).min(1));

const envSchema = z
  .object({
    NODE_ENV: z.preprocess(
      emptyToUndefined,
      z.enum(['development', 'test', 'production']).default('development'),
    ),
    PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65_535).default(4000)),

    API_BASE_URL: httpOrigin,
    CLIENT_APP_URL: httpOrigin,
    CLIENT_ORIGINS: clientOrigins,

    MONGODB_URI: z
      .string()
      .trim()
      .regex(
        /^mongodb(\+srv)?:\/\/\S+$/,
        'Must be a MongoDB connection URI (mongodb:// or mongodb+srv://)',
      ),
    MONGODB_DB_NAME: nonEmptyString,

    BETTER_AUTH_JWKS_URL: z.url(),
    BETTER_AUTH_ISSUER: httpOrigin,
    BETTER_AUTH_AUDIENCE: nonEmptyString,

    PAYMENT_PROVIDER: z.enum(['sslcommerz', 'stripe']),
    SSLCZ_STORE_ID: optionalString,
    SSLCZ_STORE_PASSWORD: optionalString,
    SSLCZ_IS_SANDBOX: optionalBoolean,
    STRIPE_SECRET_KEY: optionalString,
    STRIPE_WEBHOOK_SECRET: optionalString,

    CLOUDINARY_CLOUD_NAME: optionalString,
    CLOUDINARY_API_KEY: optionalString,
    CLOUDINARY_API_SECRET: optionalString,

    AI_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['gemini']).optional()),
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: optionalString,

    RATE_LIMIT_WINDOW_MS: optionalPositiveInt,
    RATE_LIMIT_MAX: optionalPositiveInt,
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== 'production') {
      return;
    }

    const httpsFields = [
      'API_BASE_URL',
      'CLIENT_APP_URL',
      'BETTER_AUTH_JWKS_URL',
      'BETTER_AUTH_ISSUER',
    ] as const;
    for (const field of httpsFields) {
      if (!value[field].startsWith('https://')) {
        ctx.addIssue({ code: 'custom', path: [field], message: 'Must use https:// in production' });
      }
    }

    value.CLIENT_ORIGINS.forEach((origin, index) => {
      if (!origin.startsWith('https://')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CLIENT_ORIGINS', index],
          message: 'Must use https:// origins in production',
        });
      }
    });

    const requiredInProduction: Array<readonly [string, string | undefined]> = [
      ['CLOUDINARY_CLOUD_NAME', value.CLOUDINARY_CLOUD_NAME],
      ['CLOUDINARY_API_KEY', value.CLOUDINARY_API_KEY],
      ['CLOUDINARY_API_SECRET', value.CLOUDINARY_API_SECRET],
      ['AI_PROVIDER', value.AI_PROVIDER],
      ['GEMINI_API_KEY', value.GEMINI_API_KEY],
      ['GEMINI_MODEL', value.GEMINI_MODEL],
    ];

    if (value.PAYMENT_PROVIDER === 'sslcommerz') {
      requiredInProduction.push(
        ['SSLCZ_STORE_ID', value.SSLCZ_STORE_ID],
        ['SSLCZ_STORE_PASSWORD', value.SSLCZ_STORE_PASSWORD],
      );
      if (value.SSLCZ_IS_SANDBOX === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['SSLCZ_IS_SANDBOX'],
          message: 'Required in production',
        });
      }
    } else {
      requiredInProduction.push(
        ['STRIPE_SECRET_KEY', value.STRIPE_SECRET_KEY],
        ['STRIPE_WEBHOOK_SECRET', value.STRIPE_WEBHOOK_SECRET],
      );
    }

    for (const [name, configured] of requiredInProduction) {
      if (configured === undefined) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'Required in production' });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

function formatEnvError(error: z.ZodError): string {
  const issues = error.issues.map(
    (issue) => `  - ${issue.path.join('.') || '(env)'}: ${issue.message}`,
  );
  return `Invalid environment configuration:\n${issues.join('\n')}`;
}

/**
 * Parse and validate environment variables.
 * Error messages list variable names and validation problems only — never values.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(formatEnvError(parsed.error));
  }
  return parsed.data;
}

export const env: Env = parseEnv();
