# Server domain modules

Each domain folder follows the same internal anatomy (introduced in the phase that owns it — see [system architecture §6](../../../docs/architecture/system-architecture.md#61-style-modular-monolith)):

```text
modules/<domain>/
  <domain>.routes.ts       # Express router: path + middleware chain + controller
  <domain>.controller.ts   # HTTP ↔ service adapter only (parse validated input, call service, send envelope)
  <domain>.service.ts      # business rules, ownership checks, state machines, transactions
  <domain>.repository.ts   # Mongoose queries/aggregation pipelines (accepts ClientSession where needed)
  <domain>.model.ts        # Mongoose schema/indexes (defined for the documented collections; no controllers/routes yet)
  <domain>.validation.ts   # Zod request schemas (params, query, body)
  <domain>.serializer.ts   # DTO whitelists (never return raw documents)
  <domain>.types.ts        # module-specific types when not inferable
  <domain>.index.ts        # optional explicit public surface for other modules
```

Tests live under `server/tests/` (`unit/`, `integration/`, `helpers/`), not inside module folders.

**Implemented models & middleware:** `users/user.model.ts` → `User`, `categories/category.model.ts` → `Category`, `listings/listing.model.ts` → `Listing`, `orders/order.model.ts` → `Order`, `payments/payment.model.ts` → `Payment`, `reviews/review.model.ts` → `Review`, `sellers/seller-application.model.ts` → `SellerApplication`. Shared stored enums are in `src/shared/domain-enums.ts`. Authentication/authorization middleware (`authenticate`, `authorize`, `requireApprovedSeller`, `isOwner`/`assertOwnership`) is implemented under `src/middleware/`; the `users`, `sellers`, `listings`, `orders` and `reviews` modules now include routes/controllers/services/validation/serializers, while `categories` includes routes/controllers/services/repositories/validation/serializers, and the remaining domain services, controllers and routes are not implemented yet.

**Implemented endpoints (Phase 3–6 partial):** User, Seller, Category, Listing, Order and Review modules (`users/`, `sellers/`, `categories/`, `listings/`, `orders/`, `reviews/`) implement profile management (`GET /me`, `PATCH /me`, `PATCH /seller-profile`), seller application submission/status, admin application review (list/detail/approve/reject), admin user management (list/detail/ban/promote), admin seller management (list/detail/ban), public active category reads (`GET /categories`, `GET /categories/:id`), admin category CRUD (`POST`/`PATCH`/`DELETE /admin/categories`), public listing discovery (`GET /listings`, `GET /listings/featured`, `GET /listings/:id`), seller listing management (`/seller/listings*`), admin listing moderation/feature/removal (`/admin/listings*`), buyer order creation/listing/detail (`POST /orders`, `GET /orders`, `GET /orders/:id`), buyer cancellation and delivery confirmation (`PATCH /orders/:id/cancel`, `PATCH /orders/:id/deliver`), seller sales listing/detail/shipment (`GET /seller/orders`, `GET /seller/orders/:id`, `PATCH /seller/orders/:id/ship`), buyer review submission/own review reads (`POST /reviews`, `GET /reviews/mine`), public active review reads (`GET /listings/:id/reviews`, `GET /sellers/:id/reviews`), and admin review listing/removal (`GET /admin/reviews`, `DELETE /admin/reviews/:id`). Deferred pending open questions: review moderation/re-review policy (`OQ-21`, implemented defaults below), wishlist (`OQ-23`), signed document download (`OQ-18`), seller suspension (`OQ-07`), direct-sell application variant (`OQ-04`), re-apply rules (`OQ-05`), promotion application record/business fields (`OQ-06`), category uniqueness/deactivation/delete scope (`OQ-17`), listing status/edit/re-moderation/removal policy (`OQ-10`), featured fallback/promotion (`OQ-19`), search matching/page-size semantics (`OQ-20`), trust-score formula (`OQ-22`), and payment/refund/order-policy details (`OQ-03`, `OQ-11` reservation expiry, `OQ-12` pre-payment flow, `OQ-13` delivery confirmation, `OQ-14` cancellation/refund scope). Implemented listing policy defaults: public statuses are `approved` and `active`; seller significant edits reset public listings to `pending`; rejected edits resubmit to `pending`; confirmed/fulfilled orders guard protected edits; deletion soft-archives when orders exist. Implemented order policy defaults: creation starts `pending`/`unpaid` with server-derived BDT amount and seller/listing snapshots; an atomic listing reservation (`reservedOrderId`) is held without timed expiry until cancellation; buyers can cancel only own `pending` orders with `unpaid`/`failed` payment, releasing the reservation idempotently; only approved owning sellers can ship `confirmed`/`paid` orders; only owning buyers can confirm delivery of `shipped`/`paid` orders; historical order snapshots and safe payment summaries are preserved and raw gateway responses are never exposed. Implemented review policy defaults (`OQ-21` still pending): only the authenticated buyer of a `delivered` order can create one review per order (strict rating 1–5 with optional 3–1000 character comment); the unique `orderId` index rejects duplicates including concurrent submissions; `/reviews/mine`, `/listings/:id/reviews`, `/sellers/:id/reviews` and `/admin/reviews` return safe DTOs (public/buyer views exclude removed reviews, public reads require live public listings/sellers/approved sellers/not banned); admin `DELETE /admin/reviews/:id` soft-removes idempotently with `isRemoved`/`removedBy`/`removedAt`, keeps the unique order slot and preserves historical order snapshot context.

Rules:

- Routes mount auth/validation middleware, call the controller → service, and return the standard envelope.
- Modules never import another module's Mongoose model directly; they call its exported service.
- Use Express 5 native async error forwarding; throw `AppError` instead of writing error responses in controllers.
- Authorization middleware lives in `src/middleware/` (implemented in Phase 2: `authenticate`, `authorize`, `requireApprovedSeller`); object-level ownership checks live in the service (`isOwner`/`assertOwnership`).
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
