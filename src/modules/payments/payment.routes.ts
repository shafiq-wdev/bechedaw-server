import { Router } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import controller from './payment.controller.js';
import { initiatePaymentSchema, paymentIdParamsSchema, orderIdQuerySchema } from './payment.validation.js';

const router = Router();

// Payment initiation: create payment and redirect
// Requires authentication + role gate; amount derived from DB order (client amount rejected)
router.post(
  '/initiate',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ body: initiatePaymentSchema }),
  controller.initiate.bind(controller),
);

// Browser return from payment gateway (success/fail/cancel). No auth; server verifies.
router.get('/return/:provider', controller.returnFromGateway.bind(controller));
router.post('/return/:provider', controller.returnFromGateway.bind(controller));

// Payment gateway callbacks (IPN). No JWT auth; provider verification only.
// Also mounted in app.ts before global body parsers for raw-body verification.
router.post('/callback/:provider', controller.callback.bind(controller));

// Get payment history for an order - authenticated users/sellers; owner-only
router.get(
  '/order/:orderId',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ params: orderIdQuerySchema }),
  controller.getByOrder.bind(controller),
);

// Get own payment history (mine) - authenticated users; sanitised DTOs, no gatewayResponse
router.get('/mine', defaultAuthenticate, controller.getMine.bind(controller));

// Get payment by ID - authenticated users/sellers; owner-only reads with sanitised DTO
router.get(
  '/:id',
  defaultAuthenticate,
  authorize('user', 'seller'),
  validate({ params: paymentIdParamsSchema }),
  controller.getById.bind(controller),
);

export default router;
export { router };
