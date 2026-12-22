# Bechedaw.com — Server

Express + MongoDB API for **Bechedaw.com**, a community buy/sell marketplace for pre-owned goods.

> **Status: Phase 0 backend foundation implemented.** The Express application, strict environment validation, MongoDB connection/readiness ping, CORS, JSON and URL-encoded parsing, request-id/logging pipeline, response envelopes, not-found and global error handling, health probes, graceful shutdown and smoke tests are in place. No business modules, authentication middleware or Mongoose models exist yet — see the [implementation roadmap](../docs/development/implementation-roadmap.md).

## Stack

- Node.js 24+, Express 5, TypeScript (strict, ESM / NodeNext)
- MongoDB via Mongoose (replica set or Atlas; transactions require a replica set)
- Zod for environment validation (request validation schemas arrive with domain modules)
- pino / pino-http for structured logging with redaction
- helmet, cors, express-rate-limit, jose (JWT verification via BetterAuth JWKS, Phase 2)
- Vitest + Supertest for unit and integration tests

Versions in `package.json` were pinned against the npm registry; review before installing.

## Getting started

Requires Node.js 24+ and npm, plus a running MongoDB replica set (local single-node replica set or Atlas).

```powershell
Copy-Item .env.example .env
npm run dev
```

- Liveness: <http://localhost:4000/health>
- Readiness (DB ping): <http://localhost:4000/health/ready>
- API root: <http://localhost:4000/api/v1>

| Script                                    | Purpose                                                                                              |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run dev`                             | Start with `tsx watch src/server.ts` (development)                                                   |
| `npm run build`                           | Type-check and compile `src/` to `dist/`                                                             |
| `npm run start`                           | Run the compiled server (`node dist/server.js`); set `NODE_ENV=production` and production env values |
| `npm run typecheck`                       | TypeScript without emit — application (`tsconfig.json`) and tests (`tsconfig.test.json`)             |
| `npm run lint`                            | ESLint (flat config, TypeScript)                                                                     |
| `npm run test` / `npm run test:watch`     | Vitest (unit + Supertest integration tests)                                                          |
| `npm run format` / `npm run format:check` | Prettier                                                                                             |

`npm start` expects a prior `npm run build`. The server refuses to start when required environment variables are missing or malformed.

## Environment variables

Copy `.env.example` to `.env`. `src/config/env.ts` validates configuration at startup with Zod and fails fast with variable names and messages only (never values). Empty optional values (e.g. `GEMINI_API_KEY=`) are treated as not configured.

- Required in every environment: `API_BASE_URL`, `CLIENT_APP_URL`, `CLIENT_ORIGINS`, `MONGODB_URI`, `MONGODB_DB_NAME`, `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_ISSUER`, `BETTER_AUTH_AUDIENCE`, `PAYMENT_PROVIDER`.
- Optional with defaults/overrides: `NODE_ENV` (`development`), `PORT` (`4000`), `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX`.
- `CLIENT_ORIGINS` is a comma-separated CORS allowlist of origins only (scheme://host[:port], no path, no wildcard).
- Provider keys are optional in development/test (dependent endpoints return `503 SERVICE_UNAVAILABLE` when unconfigured) and **required in production**:
  - `PAYMENT_PROVIDER=sslcommerz` → `SSLCZ_STORE_ID`, `SSLCZ_STORE_PASSWORD`, `SSLCZ_IS_SANDBOX`; `PAYMENT_PROVIDER=stripe` → `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
  - Cloudinary media: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
  - AI assistant: `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL`.
- Production enforces `https://` for `API_BASE_URL`, `CLIENT_APP_URL`, `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_ISSUER`, and every `CLIENT_ORIGINS` entry.
- `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` are validated only by the seed script, never by the runtime server. Express does not read `BETTER_AUTH_SECRET`.
- Full variable matrix: [system architecture §16](../docs/architecture/system-architecture.md#16-environment--configuration-matrix).

## Folder structure

```text
server/
  src/
    server.ts                    # entry point: DB connect, HTTP server, signal handling, graceful shutdown
    app.ts                       # Express assembly: request id/logging → helmet → CORS → parsers → routes → 404 → error handler
    config/
      env.ts                     # Zod-validated environment configuration
      database.ts                # Mongoose connect/disconnect + readiness ping
      constants.ts               # request header, body limit, timeouts
    shared/
      envelope.ts                # success/error envelope types and builders
      errors.ts                  # AppError(statusCode, code, message, details?)
      logger.ts                  # pino logger + redaction paths
    middleware/
      request-context.ts         # X-Request-Id validation/assignment and response header
      not-found.ts               # forwards 404 NOT_FOUND to the central error handler
      error-handler.ts           # AppError / ZodError / body-parser errors / INTERNAL_ERROR envelope
    routes/
      index.ts                   # /api/v1 router; domain modules mount here
    modules/
      health/                    # GET /health, GET /health/ready (plain JSON)
      README.md                  # module anatomy, boundaries and phase ownership
      users/ sellers/ categories/ listings/ orders/ payments/
      reviews/ wishlist/ notifications/ assistant/ analytics/ uploads/
    scripts/                     # seed and maintenance scripts (Phase 3+)
    types/                       # shared server types
  tests/
    setup-env.ts                 # test environment defaults (loaded before app imports)
    unit/env.test.ts             # environment validation unit tests
    integration/app.test.ts      # Supertest smoke tests for middleware/envelopes/health
    helpers/                     # shared test helpers
```

Module boundaries and responsibilities are documented in [`src/modules/README.md`](src/modules/README.md) and [system architecture §6](../docs/architecture/system-architecture.md#6-backend-architecture-express).

## API conventions

- Success: `{ "success": true, "data": ... }` (lists add `"meta": { page, limit, total, totalPages }`).
- Error: `{ "success": false, "error": { "code", "message", "details"?: [{ "field", "message" }] }, "requestId": "..." }` using the codes in [API contract §5](../docs/api/api-contract.md). `requestId` is top-level and echoed in `X-Request-Id`.
- `204 No Content` has no body. Health probes return plain JSON, not the envelope.
- Request IDs: a bounded, format-validated inbound `X-Request-Id` is reused; otherwise a UUID is generated. Assignment and structured logging run before body parsing so malformed/oversized bodies carry the same id.
- CORS: only `CLIENT_ORIGINS` are allowed; methods `GET, POST, PATCH, DELETE, OPTIONS`; headers `Authorization, Content-Type, X-Request-Id`; `credentials: false` (Bearer auth, no cross-origin cookies).
- Error responses and health probes set `Cache-Control: no-store`.
- All domain endpoints live under `/api/v1`; BetterAuth endpoints live on the Next.js client under `/api/auth/*`.
- Server-managed state changes, ownership checks, authentication, rate limiting and business modules are added in later phases.

## Phase map (server)

| Phase | Server scope                                                                            |
| ----- | --------------------------------------------------------------------------------------- |
| 0     | Foundation implemented: app, env, DB connection, health probes, envelopes/errors, tests |
| 2     | JWKS verification middleware, live-user loading, RBAC guards, `/me`                     |
| 3     | Profiles/uploads, seller applications, admin users/sellers, categories, seed script     |
| 4     | Seller listings, admin moderation, public catalogue query + search/pagination           |
| 5     | Orders + reservation, payment adapter + callbacks, order/transaction reads              |
| 6     | Fulfilment, reviews, wishlist, dashboards, admin operations, notifications/receipts     |
| 7     | AI assistant module, analytics aggregation pipelines                                    |
| 8     | Rate limits, redaction/validation audit, index and security verification                |
| 9     | Optional feature backends, production config, release docs                              |

## Documentation

- [Requirements](../docs/requirements/project-requirements.md)
- [System architecture](../docs/architecture/system-architecture.md)
- [Database schema](../docs/database/database-schema.md)
- [Business rules](../docs/domain/business-rules.md)
- [API contract](../docs/api/api-contract.md)
- [Security rules](../docs/security/security-rules.md)
