import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../middleware/authenticate.js';
import { createCategoryRouter } from '../modules/categories/category.routes.js';
import { createListingRouter } from '../modules/listings/listing.routes.js';
import { createOrderRouter } from '../modules/orders/order.routes.js';
import { createReviewRouter } from '../modules/reviews/review.routes.js';
import { createSellerRouter } from '../modules/sellers/seller.routes.js';
import { createSellerDashboardRouter } from '../modules/seller-dashboard/seller-dashboard.routes.js';
import { createUserRouter } from '../modules/users/user.routes.js';
import { createUserDashboardRouter } from '../modules/user-dashboard/user-dashboard.routes.js';
import {
  createAssistantRouter,
  type AssistantRouterOptions,
} from '../modules/assistant/assistant.routes.js';
import { createTestimonialsRouter } from '../modules/testimonials/testimonials.routes.js';
import paymentsRouter from '../modules/payments/payment.routes.js';
import adminRouter from '../modules/admin/admin.routes.js';
import { successEnvelope } from '../shared/envelope.js';

export interface ApiRouterOptions {
  readonly assistant?: AssistantRouterOptions;
}

/**
 * Domain API router (`/api/v1`).
 * User, seller, category, listing, order and review routers are mounted here;
 * admin module routes are also included.
 */
export function createApiRouter(
  authenticate: RequestHandler = defaultAuthenticate,
  options: ApiRouterOptions = {},
): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.status(200).json(successEnvelope({ name: 'Bechedaw API', version: 'v1' }));
  });
  router.use(createUserRouter(authenticate));
  router.use(createUserDashboardRouter(authenticate));
  router.use(createSellerDashboardRouter(authenticate));
  router.use(createSellerRouter(authenticate));
  router.use(createCategoryRouter(authenticate));
  router.use(createListingRouter(authenticate));
  router.use(createOrderRouter(authenticate));
  router.use(createReviewRouter(authenticate));
  router.use(createAssistantRouter(options.assistant));
  router.use(createTestimonialsRouter(authenticate));
  router.use('/payments', paymentsRouter);
  router.use('/admin', adminRouter);

  return router;
}

export const apiRouter = createApiRouter();