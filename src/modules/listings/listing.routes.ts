import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize, requireApprovedSeller } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../shared/errors.js';
import {
  approveAdminListingHandler,
  createListingHandler,
  deleteAdminListingHandler,
  deleteSellerListingHandler,
  featureAdminListingHandler,
  getAdminListingHandler,
  getListingHandler,
  getSellerListingHandler,
  listAdminListingsHandler,
  listFeaturedListingsHandler,
  listPublicListingsHandler,
  listSellerListingsHandler,
  rejectAdminListingHandler,
  updateSellerListingHandler,
} from './listing.controller.js';
import {
  createListingSchema,
  deleteListingBodySchema,
  featureListingBodySchema,
  listAdminListingsQuerySchema,
  listFeaturedListingsQuerySchema,
  listPublicListingsQuerySchema,
  listSellerListingsQuerySchema,
  listingIdParamsSchema,
  rejectListingBodySchema,
  updateListingSchema,
} from './listing.validation.js';

/**
 * Public listing reads tolerate an absent/invalid token and fall back to the
 * anonymous public view. A verified live owner/admin token may preview a
 * non-public listing on detail reads.
 */
function optionalAuthenticate(authenticate: RequestHandler): RequestHandler {
  return (req, res, next) => {
    if (req.headers.authorization === undefined) {
      next();
      return;
    }
    try {
      authenticate(req, res, (error?: unknown) => {
        if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) {
          next();
          return;
        }
        if (error !== undefined) {
          next(error);
          return;
        }
        next();
      });
    } catch (error) {
      next(error);
    }
  };
}

export function createListingRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.get(
    '/listings',
    optionalAuthenticate(authenticate),
    validate({ query: listPublicListingsQuerySchema }),
    listPublicListingsHandler,
  );
  router.get(
    '/listings/featured',
    optionalAuthenticate(authenticate),
    validate({ query: listFeaturedListingsQuerySchema }),
    listFeaturedListingsHandler,
  );
  router.get(
    '/listings/:id',
    optionalAuthenticate(authenticate),
    validate({ params: listingIdParamsSchema }),
    getListingHandler,
  );

  router.get(
    '/seller/listings',
    authenticate,
    requireApprovedSeller,
    validate({ query: listSellerListingsQuerySchema }),
    listSellerListingsHandler,
  );
  router.post(
    '/seller/listings',
    authenticate,
    requireApprovedSeller,
    validate({ body: createListingSchema }),
    createListingHandler,
  );
  router.get(
    '/seller/listings/:id',
    authenticate,
    requireApprovedSeller,
    validate({ params: listingIdParamsSchema }),
    getSellerListingHandler,
  );
  router.patch(
    '/seller/listings/:id',
    authenticate,
    requireApprovedSeller,
    validate({ params: listingIdParamsSchema, body: updateListingSchema }),
    updateSellerListingHandler,
  );
  router.delete(
    '/seller/listings/:id',
    authenticate,
    requireApprovedSeller,
    validate({ params: listingIdParamsSchema }),
    deleteSellerListingHandler,
  );

  router.get(
    '/admin/listings',
    authenticate,
    authorize('admin'),
    validate({ query: listAdminListingsQuerySchema }),
    listAdminListingsHandler,
  );
  router.get(
    '/admin/listings/:id',
    authenticate,
    authorize('admin'),
    validate({ params: listingIdParamsSchema }),
    getAdminListingHandler,
  );
  router.patch(
    '/admin/listings/:id/approve',
    authenticate,
    authorize('admin'),
    validate({ params: listingIdParamsSchema }),
    approveAdminListingHandler,
  );
  router.patch(
    '/admin/listings/:id/reject',
    authenticate,
    authorize('admin'),
    validate({ params: listingIdParamsSchema, body: rejectListingBodySchema }),
    rejectAdminListingHandler,
  );
  router.patch(
    '/admin/listings/:id/feature',
    authenticate,
    authorize('admin'),
    validate({ params: listingIdParamsSchema, body: featureListingBodySchema }),
    featureAdminListingHandler,
  );
  router.delete(
    '/admin/listings/:id',
    authenticate,
    authorize('admin'),
    validate({ params: listingIdParamsSchema, body: deleteListingBodySchema }),
    deleteAdminListingHandler,
  );

  return router;
}

export const listingRouter = createListingRouter();
