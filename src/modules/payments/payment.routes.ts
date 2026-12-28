import { Router } from 'express';
import controller from './payment.controller.js';

// Payment initiation router
const paymentInitRouter = Router();

// Payment initiation: create payment and redirect
paymentInitRouter.post('/initiate', controller.initiate);

// Payment gateway callbacks - must mount before global body parsers
// These routes are added in app.ts before the global JSON parsers (Phase 5).
// The raw body is available on req.body when called directly, or we fall back to JSON stringify.
// Important: in app.ts, the payment callback router is mounted at /api/v1/payments/callback/:provider
// BEFORE the global express.json() parser, so req.body contains the raw request body.
paymentInitRouter.post('/callback/:provider', controller.callback);

// Payment lookup by ID
paymentInitRouter.get('/:id', controller.getById);

// Get payment history for an order
paymentInitRouter.get('/order/:orderId', controller.getByOrder);

// Export the router as default, but also create named exports for the API router
const router = paymentInitRouter;

export default router;
export { router };