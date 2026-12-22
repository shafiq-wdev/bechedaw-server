import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const baseDevEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  API_BASE_URL: 'http://localhost:4000',
  CLIENT_APP_URL: 'http://localhost:3000',
  CLIENT_ORIGINS: 'http://localhost:3000,http://127.0.0.1:3000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/bechedaw',
  MONGODB_DB_NAME: 'bechedaw',
  BETTER_AUTH_JWKS_URL: 'http://localhost:3000/api/auth/jwks',
  BETTER_AUTH_ISSUER: 'http://localhost:3000',
  BETTER_AUTH_AUDIENCE: 'bechedaw-api',
  PAYMENT_PROVIDER: 'sslcommerz',
};

function productionEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    API_BASE_URL: 'https://api.example.com',
    CLIENT_APP_URL: 'https://example.com',
    CLIENT_ORIGINS: 'https://example.com,https://www.example.com',
    MONGODB_URI: 'mongodb+srv://cluster.example.mongodb.net/bechedaw',
    MONGODB_DB_NAME: 'bechedaw',
    BETTER_AUTH_JWKS_URL: 'https://example.com/api/auth/jwks',
    BETTER_AUTH_ISSUER: 'https://example.com',
    BETTER_AUTH_AUDIENCE: 'bechedaw-api',
    PAYMENT_PROVIDER: 'sslcommerz',
    SSLCZ_STORE_ID: 'store-id',
    SSLCZ_STORE_PASSWORD: 'store-password',
    SSLCZ_IS_SANDBOX: 'false',
    CLOUDINARY_CLOUD_NAME: 'cloud',
    CLOUDINARY_API_KEY: 'cloud-key',
    CLOUDINARY_API_SECRET: 'cloud-secret',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'gemini-key',
    GEMINI_MODEL: 'gemini-model',
    ...overrides,
  };
}

function envError(source: NodeJS.ProcessEnv): string {
  try {
    parseEnv(source);
  } catch (error) {
    if (error instanceof Error) {
      return error.message;
    }
    throw error;
  }
  throw new Error('Expected parseEnv to reject the configuration');
}

describe('parseEnv', () => {
  it('parses a valid development configuration and applies safe defaults', () => {
    const env = parseEnv({ ...baseDevEnv });

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(4000);
    expect(env.CLIENT_ORIGINS).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000']);
    expect(env.CLOUDINARY_API_SECRET).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.SSLCZ_STORE_PASSWORD).toBeUndefined();
  });

  it('treats empty optional values as not configured and parses booleans/numbers', () => {
    const env = parseEnv({
      ...baseDevEnv,
      NODE_ENV: 'test',
      PORT: '4100',
      CLIENT_ORIGINS: 'http://localhost:3000',
      SSLCZ_STORE_ID: '',
      SSLCZ_IS_SANDBOX: 'true',
      RATE_LIMIT_MAX: '120',
      GEMINI_API_KEY: '',
    });

    expect(env.NODE_ENV).toBe('test');
    expect(env.PORT).toBe(4100);
    expect(env.SSLCZ_STORE_ID).toBeUndefined();
    expect(env.SSLCZ_IS_SANDBOX).toBe(true);
    expect(env.RATE_LIMIT_MAX).toBe(120);
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('fails fast with the variable name when required values are missing', () => {
    const missingUri = { ...baseDevEnv };
    delete missingUri.MONGODB_URI;

    const uriMessage = envError(missingUri);
    expect(uriMessage).toContain('Invalid environment configuration');
    expect(uriMessage).toContain('MONGODB_URI');

    const missingOrigins = { ...baseDevEnv };
    delete missingOrigins.CLIENT_ORIGINS;
    expect(envError(missingOrigins)).toContain('CLIENT_ORIGINS');
  });

  it('rejects wildcard, pathed or malformed origins and connection strings', () => {
    expect(envError({ ...baseDevEnv, CLIENT_ORIGINS: '*' })).toContain('CLIENT_ORIGINS');
    expect(envError({ ...baseDevEnv, CLIENT_ORIGINS: 'http://localhost:3000/' })).toContain(
      'CLIENT_ORIGINS',
    );
    expect(envError({ ...baseDevEnv, CLIENT_ORIGINS: 'http://localhost:3000/app' })).toContain(
      'CLIENT_ORIGINS',
    );
    expect(envError({ ...baseDevEnv, MONGODB_URI: 'http://localhost:27017/bechedaw' })).toContain(
      'MONGODB_URI',
    );
  });

  it('rejects unsupported enums and out-of-range values', () => {
    expect(envError({ ...baseDevEnv, PAYMENT_PROVIDER: 'paypal' })).toContain('PAYMENT_PROVIDER');
    expect(envError({ ...baseDevEnv, AI_PROVIDER: 'openai' })).toContain('AI_PROVIDER');
    expect(envError({ ...baseDevEnv, SSLCZ_IS_SANDBOX: 'yes' })).toContain('SSLCZ_IS_SANDBOX');
    expect(envError({ ...baseDevEnv, PORT: '70000' })).toContain('PORT');
    expect(envError({ ...baseDevEnv, PORT: 'abc' })).toContain('PORT');
  });

  it('never echoes configured values in validation errors', () => {
    const message = envError({
      ...baseDevEnv,
      API_BASE_URL: 'http://user:super-secret-value@localhost:4000',
    });
    expect(message).toContain('API_BASE_URL');
    expect(message).not.toContain('super-secret-value');
  });

  it('accepts a complete production configuration', () => {
    const env = parseEnv(productionEnv());
    expect(env.NODE_ENV).toBe('production');
    expect(env.SSLCZ_IS_SANDBOX).toBe(false);
    expect(env.CLOUDINARY_API_SECRET).toBe('cloud-secret');
  });

  it('requires https production URLs and origins', () => {
    expect(envError(productionEnv({ API_BASE_URL: 'http://api.example.com' }))).toContain(
      'API_BASE_URL',
    );
    expect(envError(productionEnv({ CLIENT_APP_URL: 'http://example.com' }))).toContain(
      'CLIENT_APP_URL',
    );
    expect(
      envError(productionEnv({ BETTER_AUTH_JWKS_URL: 'http://example.com/api/auth/jwks' })),
    ).toContain('BETTER_AUTH_JWKS_URL');
    expect(
      envError(productionEnv({ CLIENT_ORIGINS: 'https://example.com,http://www.example.com' })),
    ).toContain('CLIENT_ORIGINS');
  });

  it('requires Cloudinary, AI and selected payment provider keys in production', () => {
    const withoutCloudinary = productionEnv();
    delete withoutCloudinary.CLOUDINARY_API_SECRET;
    expect(envError(withoutCloudinary)).toContain('CLOUDINARY_API_SECRET');

    const withoutGemini = productionEnv();
    delete withoutGemini.GEMINI_API_KEY;
    expect(envError(withoutGemini)).toContain('GEMINI_API_KEY');

    const withoutSslcz = productionEnv();
    delete withoutSslcz.SSLCZ_STORE_PASSWORD;
    expect(envError(withoutSslcz)).toContain('SSLCZ_STORE_PASSWORD');

    const stripeWithoutKeys = productionEnv({ PAYMENT_PROVIDER: 'stripe' });
    delete stripeWithoutKeys.SSLCZ_STORE_ID;
    delete stripeWithoutKeys.SSLCZ_STORE_PASSWORD;
    delete stripeWithoutKeys.SSLCZ_IS_SANDBOX;
    const stripeMessage = envError(stripeWithoutKeys);
    expect(stripeMessage).toContain('STRIPE_SECRET_KEY');
    expect(stripeMessage).toContain('STRIPE_WEBHOOK_SECRET');
    expect(stripeMessage).not.toContain('SSLCZ_STORE_ID');

    const stripeProd = productionEnv({
      PAYMENT_PROVIDER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test',
      STRIPE_WEBHOOK_SECRET: 'whsec_test',
    });
    delete stripeProd.SSLCZ_STORE_ID;
    delete stripeProd.SSLCZ_STORE_PASSWORD;
    delete stripeProd.SSLCZ_IS_SANDBOX;
    expect(parseEnv(stripeProd).PAYMENT_PROVIDER).toBe('stripe');
  });
});
