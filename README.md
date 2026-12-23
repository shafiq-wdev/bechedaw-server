# Bechedaw.com — Server

Express + MongoDB API for **Bechedaw.com**, a community buy/sell marketplace for pre-owned goods.

> **Status: Phase 0 backend foundation, Mongoose data models and Phase 2 authentication/authorization middleware implemented.** The Express application, strict environment validation, MongoDB connection/readiness ping, CORS, JSON and URL-encoded parsing, request-id/logging pipeline, response envelopes, not-found and global error handling, health probes, graceful shutdown and smoke tests are in place. Mongoose models for the seven documented collections (`User`, `Category`, `Listing`, `Order`, `Payment`, `Review`, `SellerApplication`) are defined with schema validation, enums, timestamps, references and indexes in `src/modules/*/*.model.ts`. BetterAuth EdDSA JWT verification (`jose` remote JWKS + live user reload), role/seller/ban guards and ownership helpers are implemented under `src/middleware/` with integration tests in `tests/integration/auth.test.ts`. No business controllers, services or domain routes are mounted yet (`/api/v1` is still a placeholder root and `/me` is not implemented) — see the [implementation roadmap](../docs/development/implementation-roadmap.md).

## Stack

- Node.js 24+, Express 5, TypeScript (strict, ESM / NodeNext)
- MongoDB via Mongoose (replica set or Atlas; transactions require a replica set)
- Zod for environment validation (request validation schemas arrive with domain modules)
- pino / pino-http for structured logging with redaction
- helmet, cors, express-rate-limit, jose 6 (EdDSA JWT verification against BetterAuth JWKS)
- Vitest + Supertest + `mongodb-memory-server` for unit and integration tests

Versions in `package.json` were pinned against the npm registry; review before installing.

## Getting started

Requires Node.js 24+ and npm, plus a running MongoDB replica set (local single-node replica set or Atlas). BetterAuth runs in the Next.js client and shares the same `MONGODB_URI`/`MONGODB_DB_NAME`.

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
- Auth values must match the client BetterAuth config: `BETTER_AUTH_JWKS_URL` = `<client origin>/api/auth/jwks`, `BETTER_AUTH_ISSUER` = client `BETTER_AUTH_URL`, `BETTER_AUTH_AUDIENCE` = client `BETTER_AUTH_JWT_AUDIENCE`.
- Provider keys are optional in development/test (dependent endpoints return `503 SERVICE_UNAVAILABLE` when unconfigured) and **required in production**:
  - `PAYMENT_PROVIDER=sslcommerz` → `SSLCZ_STORE_ID`, `SSLCZ_STORE_PASSWORD`, `SSLCZ_IS_SANDBOX`; `PAYMENT_PROVIDER=stripe` → `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
  - Cloudinary media: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
  - AI assistant: `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL`.
- Production enforces `https://` for `API_BASE_URL`, `CLIENT_APP_URL`, `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_ISSUER`, and every `CLIENT_ORIGINS` entry.
- `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` are validated only by the seed script, never by the runtime server. Express does not read `BETTER_AUTH_SECRET` and never issues BetterAuth sessions/JWTs.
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
      domain-enums.ts            # stored enum arrays and literal types for status/role/condition/provider fields
      validation.ts              # shared schema validation helpers (email, phone, currency, positive numbers)
      envelope.ts                # success/error envelope types and builders
      errors.ts                  # AppError(statusCode, code, message, details?)
      logger.ts                  # pino logger + redaction paths
    middleware/
      request-context.ts         # X-Request-Id validation/assignment and response header
      auth-context.ts            # AuthContext type + getAuthContext(req) fail-closed accessor
      authenticate.ts            # jose remote-JWKS EdDSA verification + live user reload → req.user
      authorize.ts               # authorize(...roles), requireApprovedSeller, isOwner/assertOwnership
      not-found.ts               # forwards 404 NOT_FOUND to the central error handler
      error-handler.ts           # AppError / ZodError / body-parser errors / INTERNAL_ERROR envelope
    routes/
      index.ts                   # /api/v1 router; domain modules mount here
    modules/
      health/                    # GET /health, GET /health/ready (plain JSON)
      users/user.model.ts        # users collection (Mongoose model)
      categories/category.model.ts            # categories collection
      listings/listing.model.ts               # listings collection
      orders/order.model.ts                   # orders collection
      payments/payment.model.ts               # payments collection
      reviews/review.model.ts                 # reviews collection
      sellers/seller-application.model.ts     # sellerApplications collection
      README.md                  # module anatomy, boundaries and phase ownership
      wishlist/ notifications/ assistant/ analytics/ uploads/
    scripts/                     # seed and maintenance scripts (Phase 3+)
    types/
      express.d.ts               # Express Request augmentation for `req.user?: AuthContext`
  tests/
    setup-env.ts                 # test environment defaults (loaded before app imports)
    unit/env.test.ts             # environment validation unit tests
    integration/app.test.ts      # Supertest smoke tests for middleware/envelopes/health
    integration/models.test.ts   # Mongoose compilation, validation, indexes, references and order history tests
    integration/auth.test.ts     # JWT verification, live-user reload, RBAC/seller/ban guards, ownership tests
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
- All domain endpoints live under `/api/v1`; BetterAuth endpoints live on the Next.js client under `/api/auth/*` and are not duplicated here.
- Readiness probe currently checks MongoDB only (`checks: { db: "ok" | "unavailable" }`); JWKS reachability is not yet probed by `/health/ready`.

### Authentication & authorization

- **JWT verification (`authenticate`)**: reads `Authorization: Bearer <token>`, verifies with `jose` against `BETTER_AUTH_JWKS_URL` (`algorithms: ['EdDSA']`, required `iss`/`aud`/`sub`/`exp`/`iat`, issuer `BETTER_AUTH_ISSUER`, audience `BETTER_AUTH_AUDIENCE`), validates `sub` as a 24-hex ObjectId, then loads the live `users` document (`_id`, `role`, `sellerStatus`, `isBanned`). Remote JWKS uses a 5s timeout, 30s cooldown after unknown keys and 10-minute cache max age.
- **Live state is authoritative**: JWT claims other than `sub` are ignored. `req.user` is an immutable `AuthContext` (`userId`, `role`, `sellerStatus`, `isBanned`); use `getAuthContext(req)`. Role/status/ban changes and deleted users take effect on the next request.
- **Failure mapping**: missing/malformed/invalid/expired JWT, wrong algorithm/issuer/audience, invalid `sub`, unknown/deleted user → `401 UNAUTHENTICATED`; live `isBanned=true` → `403 ACCOUNT_BANNED`; JWKS retrieval or database failure during auth → `503 SERVICE_UNAVAILABLE` (fail closed).
- **Role guards**: `authorize(...roles)` allows only live roles in the list, otherwise `403 FORBIDDEN` (banned checked first). `requireApprovedSeller` requires live `role=seller` and `sellerStatus=approved`, otherwise `403 SELLER_NOT_APPROVED` (banned → `403 ACCOUNT_BANNED`). UI guards are never security.
- **Ownership**: `isOwner(auth, ownerId)` compares the live user id; `assertOwnership(auth, ownerId, failure?)` throws `404 NOT_FOUND` by default (resources hidden from callers) and accepts a custom code/message. Services enforce ownership and state checks.
- **Route chain**: `authenticate` → `authorize`/`requireApprovedSeller` → validation → controller. Services/controllers must derive identity and authorization state from `getAuthContext(req)`, never from request body/query (`sellerId`, `role`, `status`, etc.). The middleware is implemented and covered by test-only routes in `tests/integration/auth.test.ts`; production domain routes will mount it as modules are added.
- **Data boundary**: BetterAuth owns `users` identity fields plus `sessions`, `accounts`, `verifications` and `jwkss` (JWT plugin `jwks` pluralized by `usePlural: true`; verified in smoke testing). Express never verifies/stores passwords, never receives `BETTER_AUTH_SECRET`, and does not write BetterAuth collections. Live `users` collection stores `role`, `sellerStatus`, `isBanned`, `wishlist`, profile/business fields alongside identity fields.
- **Password/credential handling** belongs to BetterAuth in the Next.js client; Express only consumes short-lived JWTs (15 minutes, no PII/role claims).

## Phase map (server)

| Phase | Server scope                                                                                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0     | Foundation implemented: app, env, DB connection, health probes, envelopes/errors, models, tests                                                              |
| 2     | Implemented: JWKS verification, live-user reload, RBAC/approved-seller/ownership guards + integration tests; `/me` and protected domain routes still pending |
| 3     | Profiles/uploads, seller applications, admin users/sellers, categories, seed script                                                                          |
| 4     | Seller listings, admin moderation, public catalogue query + search/pagination                                                                                |
| 5     | Orders + reservation, payment adapter + callbacks, order/transaction reads                                                                                   |
| 6     | Fulfilment, reviews, wishlist, dashboards, admin operations, notifications/receipts                                                                          |
| 7     | AI assistant module, analytics aggregation pipelines                                                                                                         |
| 8     | Rate limits, redaction/validation audit, index and security verification                                                                                     |
| 9     | Optional feature backends, production config, release docs                                                                                                   |

**Data models:** The Mongoose schemas for the seven documented collections were implemented from [database-schema.md](../docs/database/database-schema.md), including schema validation, enum constraints, references, unique/partial/sparse indexes and immutable order history fields. Controllers, services and domain routes remain scoped to the phases above; production index sync follows the release index procedure (Phase 8/9).

## Documentation

- [Requirements](../docs/requirements/project-requirements.md)
- [System architecture](../docs/architecture/system-architecture.md)
- [Database schema](../docs/database/database-schema.md)
- [Business rules](../docs/domain/business-rules.md)
- [API contract](../docs/api/api-contract.md)
- [Security rules](../docs/security/security-rules.md)
- [Authorization matrix](../docs/security/authorization-matrix.md)
