import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import controller from './payment.controller.js';
import {
  initiatePaymentSchema,
  paymentIdParamsSchema,
  orderIdQuerySchema,
} from './payment.validation.js';

// Payment initiation router
const paymentInitRouter = Router();

// Payment initiation: create payment and redirect
// Requires authentication + role gate; amount derived from DB order (client amount rejected)
paymentInitRouter.post(
  '/initiate',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ body: initiatePaymentSchema }),
  controller.initiate,
);

// Payment gateway callbacks - must mount before global body parsers
// These routes are added in app.ts before the global JSON parsers (Phase 5).
// The raw body is available on req.body when called directly, or we fall back to JSON stringify.
// Important: in app.ts, the payment callback router is mounted at /api/v1/payments/callback/:provider
// BEFORE the global express.json() parser, so req.body contains the raw request body.
// NO JWT verification - provider signature verification only.
paymentInitRouter.post(
  '/callback/:provider',
  controller.callback,
);

// Get payment by ID - authenticated users/sellers; owner-only reads with sanitised DTO
paymentInitRouter.get(
  '/:id',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ params: paymentIdParamsSchema }),
  controller.getById,
);

// Get payment history for an order - authenticated users/sellers; owner-only
paymentInitRouter.get(
  '/order/:orderId',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ params: orderIdQuerySchema }),
  controller.getByOrder,
);

// Get own payment history (mine) - authenticated users; sanitised DTOs, no gatewayResponse
paymentInitRouter.get(
  '/mine',
  defaultAuthenticate,
  validate({ query: orderIdQuerySchema }),
  controller.getMine,
);

// Export the router as default, but also create named exports for the API router
const router = paymentInitRouter;

export default router;
export { router };