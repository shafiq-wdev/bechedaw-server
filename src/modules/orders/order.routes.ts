import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize, requireApprovedSeller } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import {
  cancelBuyerOrderHandler,
  createOrderHandler,
  deliverBuyerOrderHandler,
  deliverSellerOrderHandler,
  downloadBuyerOrderReceiptHandler,
  getBuyerOrderHandler,
  getSellerOrderHandler,
  listBuyerOrdersHandler,
  listSellerOrdersHandler,
  shipSellerOrderHandler,
} from './order.controller.js';
import {
  cancelOrderBodySchema,
  createOrderSchema,
  listBuyerOrdersQuerySchema,
  listSellerOrdersQuerySchema,
  orderIdParamsSchema,
  shipOrderBodySchema,
} from './order.validation.js';

export function createOrderRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.post(
    '/orders',
    authenticate,
    authorize('user', 'seller'),
    validate({ body: createOrderSchema }),
    createOrderHandler,
  );
  router.get(
    '/orders',
    authenticate,
    authorize('user', 'seller'),
    validate({ query: listBuyerOrdersQuerySchema }),
    listBuyerOrdersHandler,
  );
  router.get(
    '/orders/:id',
    authenticate,
    authorize('user', 'seller'),
    validate({ params: orderIdParamsSchema }),
    getBuyerOrderHandler,
  );
  router.get(
    '/orders/:id/receipt',
    authenticate,
    authorize('user', 'seller'),
    validate({ params: orderIdParamsSchema }),
    downloadBuyerOrderReceiptHandler,
  );
  router.patch(
    '/orders/:id/cancel',
    authenticate,
    authorize('user', 'seller'),
    validate({ params: orderIdParamsSchema, body: cancelOrderBodySchema }),
    cancelBuyerOrderHandler,
  );
  router.patch(
    '/orders/:id/deliver',
    authenticate,
    authorize('user', 'seller'),
    validate({ params: orderIdParamsSchema }),
    deliverBuyerOrderHandler,
  );

  router.get(
    '/seller/orders',
    authenticate,
    requireApprovedSeller,
    validate({ query: listSellerOrdersQuerySchema }),
    listSellerOrdersHandler,
  );
  router.get(
    '/seller/orders/:id',
    authenticate,
    requireApprovedSeller,
    validate({ params: orderIdParamsSchema }),
    getSellerOrderHandler,
  );
  router.patch(
    '/seller/orders/:id/ship',
    authenticate,
    requireApprovedSeller,
    validate({ params: orderIdParamsSchema, body: shipOrderBodySchema }),
    shipSellerOrderHandler,
  );
  router.patch(
    '/seller/orders/:id/deliver',
    authenticate,
    requireApprovedSeller,
    validate({ params: orderIdParamsSchema }),
    deliverSellerOrderHandler,
  );

  return router;
}

export const orderRouter = createOrderRouter();
