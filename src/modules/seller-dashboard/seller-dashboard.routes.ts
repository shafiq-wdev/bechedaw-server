import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { requireApprovedSeller } from '../../middleware/authorize.js';
import { getSellerDashboardOverviewHandler } from './seller-dashboard.controller.js';

export function createSellerDashboardRouter(
  authenticate: RequestHandler = defaultAuthenticate,
): Router {
  const router = Router();

  router.get(
    '/dashboard/seller/overview',
    authenticate,
    requireApprovedSeller,
    getSellerDashboardOverviewHandler,
  );

  return router;
}

export const sellerDashboardRouter = createSellerDashboardRouter();
