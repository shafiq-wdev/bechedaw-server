import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import {
  createReviewHandler,
  listAdminReviewsHandler,
  listListingReviewsHandler,
  listMyReviewsHandler,
  listSellerReviewsHandler,
  removeAdminReviewHandler,
} from './review.controller.js';
import {
  createReviewSchema,
  listAdminReviewsQuerySchema,
  listEntityReviewsQuerySchema,
  listMyReviewsQuerySchema,
  reviewIdParamsSchema,
} from './review.validation.js';

export function createReviewRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.post(
    '/reviews',
    authenticate,
    authorize('user', 'seller'),
    validate({ body: createReviewSchema }),
    createReviewHandler,
  );
  router.get(
    '/reviews/mine',
    authenticate,
    authorize('user', 'seller'),
    validate({ query: listMyReviewsQuerySchema }),
    listMyReviewsHandler,
  );

  router.get(
    '/listings/:id/reviews',
    validate({ params: reviewIdParamsSchema, query: listEntityReviewsQuerySchema }),
    listListingReviewsHandler,
  );
  router.get(
    '/sellers/:id/reviews',
    validate({ params: reviewIdParamsSchema, query: listEntityReviewsQuerySchema }),
    listSellerReviewsHandler,
  );

  router.get(
    '/admin/reviews',
    authenticate,
    authorize('admin'),
    validate({ query: listAdminReviewsQuerySchema }),
    listAdminReviewsHandler,
  );
  router.delete(
    '/admin/reviews/:id',
    authenticate,
    authorize('admin'),
    validate({ params: reviewIdParamsSchema }),
    removeAdminReviewHandler,
  );

  return router;
}

export const reviewRouter = createReviewRouter();
