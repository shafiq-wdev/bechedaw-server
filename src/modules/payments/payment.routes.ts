import { Router } from 'express';
import {
  createPaymentHandler,
  paymentCallbackHandler,
  getPaymentHandler,
  getPaymentsByOrderHandler,
} from './payment.controller.js';

// Payment initiation route
const paymentInitRouter = Router();
paymentInitRouter.post('/', createPaymentHandler);

// Payment gateway callbacks - must mount before global body parsers
// These routes are added in app.ts before the global JSON parsers
paymentInitRouter.post('/callback/:provider', paymentCallbackHandler);

// Payment lookup by ID
paymentInitRouter.get('/:id', getPaymentHandler);

// Get payment history for an order
paymentInitRouter.get('/order/:orderId', getPaymentsByOrderHandler);

// Export the router as default, but also create a named export for the API router
const router = paymentInitRouter;

export default router;
export { router };