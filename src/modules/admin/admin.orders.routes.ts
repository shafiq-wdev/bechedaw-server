import { Router } from 'express';
import {
  listAdminOrdersHandler,
  getAdminOrderHandler,
  handleRefundHandler,
} from './admin.orders.controller.js';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';

const router = Router();

// List all orders with filtering and search
router.get(
  '/',
  defaultAuthenticate,
  authorize('admin'),
  listAdminOrdersHandler,
);

// Get single order details
router.get(
  '/:id',
  defaultAuthenticate,
  authorize('admin'),
  getAdminOrderHandler,
);

// Handle refund request
router.post(
  '/:id/refund',
  defaultAuthenticate,
  authorize('admin'),
  handleRefundHandler,
);

export default router;