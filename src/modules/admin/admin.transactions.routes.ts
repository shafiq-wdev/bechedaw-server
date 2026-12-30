import { Router } from 'express';
import { listAdminTransactionsHandler } from './admin.transactions.controller.js';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';

const router = Router();

// List all payment transactions with filtering and search
router.get(
  '/',
  defaultAuthenticate,
  authorize('admin'),
  listAdminTransactionsHandler,
);

export default router;