# Server domain modules

Each domain folder follows the same internal anatomy (introduced in the phase that owns it — see [system architecture §6](../../../docs/architecture/system-architecture.md#61-style-modular-monolith)):

```text
modules/<domain>/
  <domain>.routes.ts       # Express router: path + middleware chain + controller
  <domain>.controller.ts   # HTTP ↔ service adapter only (parse validated input, call service, send envelope)
  <domain>.service.ts      # business rules, ownership checks, state machines, transactions
  <domain>.repository.ts   # Mongoose queries/aggregation pipelines (accepts ClientSession where needed)
  <domain>.model.ts        # Mongoose schema/indexes (only after OQ approvals)
  <domain>.validation.ts   # Zod request schemas (params, query, body)
  <domain>.serializer.ts   # DTO whitelists (never return raw documents)
  <domain>.types.ts        # module-specific types when not inferable
  <domain>.index.ts        # optional explicit public surface for other modules
```

Tests live under `server/tests/` (`unit/`, `integration/`, `helpers/`), not inside module folders.

Rules:

- Routes mount auth/validation middleware, call the controller → service, and return the standard envelope.
- Modules never import another module's Mongoose model directly; they call its exported service.
- Use Express 5 native async error forwarding; throw `AppError` instead of writing error responses in controllers.
- Authorization middleware lives in `src/middleware/` (added in Phase 2); object-level ownership checks live in the service.
- Do not introduce a generic repository abstraction, DI container, event bus or CQRS layer.

| Folder          | Phase | Responsibility                                                              |
| --------------- | ----- | --------------------------------------------------------------------------- |
| `health`        | 0     | Liveness/readiness endpoints (implemented, plain JSON)                      |
| `uploads`       | 3     | Signed upload URLs, public vs private media                                 |
| `sellers`       | 3     | Seller applications, approve/reject, promotion                              |
| `categories`    | 3     | Category CRUD, delete guard                                                 |
| `users`         | 3     | Profiles, admin user management, ban/unban                                  |
| `listings`      | 4     | Seller listing CRUD, admin moderation, public search/filter/sort/pagination |
| `orders`        | 5     | Order creation, reservation, fulfilment transitions                         |
| `payments`      | 5     | Provider adapter, initiation, callbacks, refunds, transactions              |
| `reviews`       | 6     | Review eligibility, submission, admin moderation                            |
| `wishlist`      | 6     | Saved listings                                                              |
| `notifications` | 6     | In-app notifications (pending `OQ-24`)                                      |
| `assistant`     | 7     | Grounded Bechedaw Assistant                                                 |
| `analytics`     | 6–7   | Dashboard overview and analytics aggregation pipelines                      |
