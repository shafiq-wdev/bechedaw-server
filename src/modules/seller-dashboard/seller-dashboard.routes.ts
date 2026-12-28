import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { getSellerDashboardHandler } from './seller-dashboard.controller.js';

export function createSellerDashboardRouter(
  authenticate: RequestHandler = defaultAuthenticate,
): Router {
  const router = Router();

  // Seller dashboard overview - requires authentication
  router.get('/overview', authenticate, getSellerDashboardHandler);

  return router;
}

export const sellerDashboardRouter = createSellerDashboardRouter();