import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import {
  approveAdminSellerHandler,
  approveSellerApplicationHandler,
  banAdminSellerHandler,
  getAdminSellerApplicationHandler,
  getAdminSellerHandler,
  getMySellerApplicationHandler,
  listAdminSellerApplicationsHandler,
  listAdminSellersHandler,
  rejectSellerApplicationHandler,
  submitSellerApplicationHandler,
} from './seller.controller.js';
import {
  adminSellerDetailQuerySchema,
  applicationIdParamsSchema,
  banSellerBodySchema,
  listAdminApplicationsQuerySchema,
  listAdminSellersQuerySchema,
  rejectApplicationBodySchema,
  sellerIdParamsSchema,
  submitSellerApplicationSchema,
} from './seller.validation.js';

export function createSellerRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.post(
    '/seller-applications',
    authenticate,
    authorize('user'),
    validate({ body: submitSellerApplicationSchema }),
    submitSellerApplicationHandler,
  );
  router.get(
    '/seller-applications/me',
    authenticate,
    authorize('user', 'seller'),
    getMySellerApplicationHandler,
  );

  router.get(
    '/admin/seller-applications',
    authenticate,
    authorize('admin'),
    validate({ query: listAdminApplicationsQuerySchema }),
    listAdminSellerApplicationsHandler,
  );
  router.get(
    '/admin/seller-applications/:id',
    authenticate,
    authorize('admin'),
    validate({ params: applicationIdParamsSchema }),
    getAdminSellerApplicationHandler,
  );
  router.patch(
    '/admin/seller-applications/:id/approve',
    authenticate,
    authorize('admin'),
    validate({ params: applicationIdParamsSchema }),
    approveSellerApplicationHandler,
  );
  router.patch(
    '/admin/seller-applications/:id/reject',
    authenticate,
    authorize('admin'),
    validate({ params: applicationIdParamsSchema, body: rejectApplicationBodySchema }),
    rejectSellerApplicationHandler,
  );

  router.get(
    '/admin/sellers',
    authenticate,
    authorize('admin'),
    validate({ query: listAdminSellersQuerySchema }),
    listAdminSellersHandler,
  );
  router.get(
    '/admin/sellers/:id',
    authenticate,
    authorize('admin'),
    validate({ params: sellerIdParamsSchema, query: adminSellerDetailQuerySchema }),
    getAdminSellerHandler,
  );
  router.patch(
    '/admin/sellers/:id/approve',
    authenticate,
    authorize('admin'),
    validate({ params: sellerIdParamsSchema }),
    approveAdminSellerHandler,
  );
  router.patch(
    '/admin/sellers/:id/ban',
    authenticate,
    authorize('admin'),
    validate({ params: sellerIdParamsSchema, body: banSellerBodySchema }),
    banAdminSellerHandler,
  );

  return router;
}

export const sellerRouter = createSellerRouter();
