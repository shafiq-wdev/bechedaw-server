import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { PaymentService } from './payment.service.js';
import { FakePaymentProvider, PaymentProviderError } from '../../shared/payment-provider.js';

import { Payment } from '../payments/payment.model.js';
import { Order } from '../orders/order.model.js';
import { Types } from 'mongoose';

export default new (class PaymentController {
  constructor(public service: PaymentService = new PaymentService(new FakePaymentProvider())) {}

  /** POST /api/v1/payments/initiate - Create payment and initiate gateway */
  async initiate(req: Request, res: Response): Promise<void> {
    try {
      const auth = { userId: (req as any).user?.userId ?? '' };
      const { orderId } = req.validated?.body as { orderId: string };

      // Look up the order server-side and derive amount from DB (client amount is ignored)
      const order = await Order.findById(orderId).select('amount buyerId sellerId currency').lean();
      if (!order) {
        res.status(404).json(
          errorEnvelope('ORDER_NOT_FOUND', 'Order not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Enforce buyer ownership for payment initiation
      if (order.buyerId.toString() !== auth.userId) {
        res.status(403).json(
          errorEnvelope('NOT_ORDER_BUYER', 'Only the order buyer can initiate payment', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Use the DB-derived amount; reject any client-supplied amount tampering
      const dbAmount = order.amount;
      const currency = order.currency ?? 'BDT';
      const method = (req.validated?.body as { method?: string }).method ?? 'sslcommerz';

      const { payment, redirectUrl } = await this.service.createAndInitiate(
        orderId,
        dbAmount,
        method,
        currency,
        req,
      );

      res.status(201).json(
        successEnvelope({ success: true, data: { payment, redirectUrl } }),
      );
    } catch (error) {
      // Type cast to access instanceof - avoid binding 'error' to outer scope
      const err = error as Error & { code?: string };
      if (err instanceof PaymentProviderError) {
        // $FlowFixate no-unused-vars
        res.status(502).json(
          errorEnvelope('PAYMENT_GATEWAY_ERROR', err.message, res.locals.requestId ?? 'unknown'),
        );
      } else {
        // $FlowFixate no-unused-vars
        res.status(500).json(
          errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to create payment', res.locals.requestId ?? 'unknown'),
        );
      }
    }
  }

  /** POST /api/v1/payments/callback/:provider - Raw callback handler (mounted before global body parsers in app.ts) */
  async callback(req: Request, res: Response): Promise<void> {
    try {
      const { provider } = req.params;

      const headersRecord: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers as Record<string, string | string[] | undefined>)) {
        if (typeof value === 'string') {
          headersRecord[key] = value;
        }
      }

      if (provider === 'sslcommerz') {
        await this.service.handleCallback(
          // req.body is raw because this router mounts before express.json()
          typeof req.body === 'string' ? req.body : JSON.stringify(req.body),
          headersRecord,
          res,
        );
      } else if (provider === 'stripe') {
        await this.service.handleCallback(
          typeof req.body === 'string' ? req.body : JSON.stringify(req.body),
          headersRecord,
          res,
        );
      } else {
        res.status(400).json(
          errorEnvelope('INVALID_PROVIDER', 'Unsupported payment provider', res.locals.requestId ?? 'unknown'),
        );
      }
    } catch (error) {
      // Type cast to access instanceof - avoid binding 'error' to outer scope
      const err = error as Error & { code?: string };
      if (err instanceof PaymentProviderError) {
        res.status(502).json(
          errorEnvelope('PAYMENT_GATEWAY_ERROR', err.message, res.locals.requestId ?? 'unknown'),
        );
      } else {
        res.status(500).json(
          errorEnvelope('INTERNAL_SERVER_ERROR', 'Payment callback failed', res.locals.requestId ?? 'unknown'),
        );
      }
    }
  }

  /** GET /api/v1/payments/:id - Get payment by ID */
  async getById(req: Request, res: Response): Promise<void> {
    try {
      const auth = (req as any).user;
      const { id } = req.validated?.params as { id: string };

      const payment = await Payment.findById(id).lean();
      if (!payment) {
        res.status(404).json(
          errorEnvelope('PAYMENT_NOT_FOUND', 'Payment not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Look up the associated order to determine ownership
      const order = await Order.findById(payment.orderId).select('buyerId sellerId').lean();
      if (!order) {
        res.status(404).json(
          errorEnvelope('ORDER_NOT_FOUND', 'Associated order not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Authorize: buyer or seller of the associated order may read this payment
      const isBuyer = order.buyerId.toString() === auth.userId;
      const isSeller = order.sellerId.toString() === auth.userId;

      if (!isBuyer && !isSeller) {
        // Non-owner receives 404 to prevent id probing
        res.status(404).json(
          errorEnvelope('PAYMENT_NOT_FOUND', 'Payment not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Build a sanitised DTO: exclude gatewayResponse for non-admins
      const sanitized = {
        _id: payment._id,
        transactionId: payment.transactionId,
        amount: payment.amount,
        currency: payment.currency,
        method: payment.method,
        status: payment.status,
        providerRef: payment.providerRef,
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
      };

      res.json(successEnvelope({ success: true, data: sanitized }));
    } catch {
      res.status(500).json(
        errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch payment', res.locals.requestId ?? 'unknown'),
      );
    }
  }

  /** GET /api/v1/payments/order/:orderId - Get payments by order ID */
  async getByOrder(req: Request, res: Response): Promise<void> {
    try {
      const auth = (req as any).user;
      const { orderId } = req.validated?.params as { orderId: string };

      const order = await Order.findById(orderId).select('buyerId sellerId').lean();
      if (!order) {
        res.status(404).json(
          errorEnvelope('ORDER_NOT_FOUND', 'Order not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Authorize: buyer or seller of the order may read payments for it
      const isBuyer = order.buyerId.toString() === auth.userId;
      const isSeller = order.sellerId.toString() === auth.userId;

      if (!isBuyer && !isSeller) {
        res.status(404).json(
          errorEnvelope('PAYMENT_NOT_FOUND', 'No payments accessible for this order', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      const payments = await Payment.find({ orderId }).lean();

      // Build sanitised DTOs: exclude gatewayResponse for non-admins
      const sanitized = payments.map((payment) => ({
        _id: payment._id,
        transactionId: payment.transactionId,
        amount: payment.amount,
        currency: payment.currency,
        method: payment.method,
        status: payment.status,
        providerRef: payment.providerRef,
        createdAt: payment.createdAt,
        updatedAt: payment.updatedAt,
      }));

      res.json(successEnvelope({ success: true, data: sanitized }));
    } catch {
      res.status(500).json(
        errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch payments', res.locals.requestId ?? 'unknown'),
      );
    }
  }

  /** GET /api/v1/payments/mine - Get own payment history */
  async getMine(req: Request, res: Response): Promise<void> {
    try {
      const auth = (req as any).user;

      // Buyer: get payments for their orders
      const buyerOrders = await Order.find({ buyerId: auth.userId }).select('_id').lean();
      const buyerOrderIds = buyerOrders.map((o) => o._id);

      // Seller (approved): get payments for their sales
      const sellerPayments = await Payment.find({
        sellerId: auth.userId,
      })
        .populate('orderId', 'buyerId sellerId')
        .lean();

      // Build combined result: buyer's orders + seller's sales
      const allPayments: any[] = [];

      // Add payments from buyer's orders
      if (buyerOrderIds.length > 0) {
        const buyerPayments = await Payment.find({ orderId: { $in: buyerOrderIds } }).lean();
        for (const p of buyerPayments) {
          allPayments.push({
            _id: p._id,
            transactionId: p.transactionId,
            amount: p.amount,
            currency: p.currency,
            method: p.method,
            status: p.status,
            providerRef: p.providerRef,
            createdAt: p.createdAt,
            updatedAt: p.updatedAt,
          });
        }
      }

      // Add payments from seller's sales (sanitised)
      for (const p of sellerPayments) {
        allPayments.push({
          _id: p._id,
          transactionId: p.transactionId,
          amount: p.amount,
          currency: p.currency,
          method: p.method,
          status: p.status,
          providerRef: p.providerRef,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        });
      }

      res.json(successEnvelope({ success: true, data: allPayments }));
    } catch {
      res.status(500).json(
        errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch own payment history', res.locals.requestId ?? 'unknown'),
      );
    }
  }
})();