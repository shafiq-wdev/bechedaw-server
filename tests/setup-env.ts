/**
 * Test environment defaults. Executed before test files (and therefore before
 * `src/config/env.ts` parses `process.env`). dotenv does not override existing variables.
 */
import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.PORT = '4000';
process.env.API_BASE_URL = 'http://localhost:4000';
process.env.CLIENT_APP_URL = 'http://localhost:3000';
process.env.CLIENT_ORIGINS = 'http://localhost:3000,http://127.0.0.1:3000';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/bechedaw_test';
process.env.MONGODB_DB_NAME = 'bechedaw_test';
process.env.BETTER_AUTH_JWKS_URL = 'http://localhost:3000/api/auth/jwks';
process.env.BETTER_AUTH_ISSUER = 'http://localhost:3000';
process.env.BETTER_AUTH_AUDIENCE = 'bechedaw-api';
process.env.PAYMENT_PROVIDER = 'sslcommerz';
process.env.SSLCZ_STORE_ID = '';
process.env.SSLCZ_STORE_PASSWORD = '';
process.env.SSLCZ_IS_SANDBOX = 'true';
process.env.STRIPE_SECRET_KEY = '';
process.env.STRIPE_WEBHOOK_SECRET = '';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';
process.env.AI_PROVIDER = 'gemini';
process.env.GEMINI_API_KEY = '';
process.env.GEMINI_MODEL = '';
