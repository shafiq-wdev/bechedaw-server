import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { PaymentService } from './payment.service.js';
import { StripeProvider } from '../../shared/stripe-provider.js';
import type { PaymentProvider } from '../../shared/payment-provider.js';
import { FakePaymentProvider, PaymentProviderError } from '../../shared/payment-provider.js';

import { Payment } from '../payments/payment.model.js';
import { Order } from '../orders/order.model.js';
import { Types } from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../shared/logger.js';

function getProvider(method: string): PaymentProvider {
  if (method === 'stripe') {
    return new StripeProvider(
      env.STRIPE_SECRET_KEY ?? '',
      env.STRIPE_WEBHOOK_SECRET ?? '',
    );
  }
  return new FakePaymentProvider();
}

function getStripeProvider(): StripeProvider {
  return new StripeProvider(env.STRIPE_SECRET_KEY ?? '', env.STRIPE_WEBHOOK_SECRET ?? '');
}

export default new (class PaymentController {
  constructor(public service: PaymentService = new PaymentService(new FakePaymentProvider())) {}

  /** POST /api/v1/payments/initiate - Create payment and initiate gateway */
  async initiate(req: Request, res: Response): Promise<void> {
    try {
      const auth = { userId: (req as any).user?.userId ?? '' };
      const { orderId } = req.validated?.body as { orderId: string };

      // Look up the order server-side and derive amount from DB (client amount is ignored)
      const order = await Order.findById(orderId)
        .select('amount buyerId sellerId currency status paymentStatus')
        .lean();
      if (!order) {
        res.status(404).json(
          errorEnvelope('ORDER_NOT_FOUND', 'Order not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }

      // Enforce buyer ownership for payment initiation
      if (order.buyerId.toString() !== auth.userId) {
        res.status(403).json(
          errorEnvelope(
            'NOT_ORDER_BUYER',
            'Only the order buyer can initiate payment',
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }

      // Do not allow payment for cancelled/invalid orders
      if (order.status === 'cancelled' || order.status === 'refunded') {
        res.status(400).json(
          errorEnvelope(
            'ORDER_NOT_PAYABLE',
            'This order cannot be paid in its current state',
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }

      // Prevent multiple successful payments for the same order
      if (order.paymentStatus === 'paid') {
        res.status(409).json(
          errorEnvelope(
            'PAYMENT_ALREADY_PAID',
            'This order has already been paid',
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }

      // Use the DB-derived amount; reject any client-supplied amount tampering
      const dbAmount = order.amount;
      const currency = order.currency ?? 'BDT';
      const method = (req.validated?.body as { method?: string }).method ?? 'stripe';

      // Only the configured provider is accepted
      if (method !== 'stripe') {
        res.status(400).json(
          errorEnvelope(
            'INVALID_PROVIDER',
            'Unsupported payment provider',
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }

      // Select the appropriate payment provider based on the method
      const provider = getProvider(method);
      const paymentService = new PaymentService(provider);

      const { payment, redirectUrl } = await paymentService.createAndInitiate(
        orderId,
        dbAmount,
        method,
        currency,
        req,
      );

      res.status(201).json(successEnvelope({ payment, redirectUrl }));
    } catch (error) {
      const err = error as Error & { code?: string };
      if (err.code === 'PAYMENT_ALREADY_PAID') {
        res.status(409).json(
          errorEnvelope(
            'PAYMENT_ALREADY_PAID',
            err.message,
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }
      if (err instanceof PaymentProviderError) {
        res.status(502).json(
          errorEnvelope('PAYMENT_GATEWAY_ERROR', err.message, res.locals.requestId ?? 'unknown'),
        );
      } else {
        res.status(500).json(
          errorEnvelope(
            'INTERNAL_SERVER_ERROR',
            'Failed to create payment',
            res.locals.requestId ?? 'unknown',
          ),
        );
      }
    }
  }

  /** POST /api/v1/payments/callback/:provider - Raw callback handler (mounted before global body parsers in app.ts) */
  async callback(req: Request, res: Response): Promise<void> {
    try {
      const { provider } = req.params;

      if (provider !== 'stripe') {
        res
          .status(400)
          .json(
            errorEnvelope(
              'INVALID_PROVIDER',
              'Unsupported payment provider',
              res.locals.requestId ?? 'unknown',
            ),
          );
        return;
      }

      // Webhook verification needs a signing secret; without it the payload
      // cannot be trusted. (The browser return flow does not need it.)
      if (!env.STRIPE_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET.includes('your_stripe_webhook')) {
        res.status(503).json(
          errorEnvelope(
            'WEBHOOK_NOT_CONFIGURED',
            'Stripe webhook secret is not configured (STRIPE_WEBHOOK_SECRET)',
            res.locals.requestId ?? 'unknown',
          ),
        );
        return;
      }

      const headersRecord: Record<string, string> = {};
      for (const [key, value] of Object.entries(
        req.headers as Record<string, string | string[] | undefined>,
      )) {
        if (typeof value === 'string') {
          headersRecord[key] = value;
        }
      }

      if (provider !== 'stripe') {
        res
          .status(400)
          .json(
            errorEnvelope(
              'INVALID_PROVIDER',
              'Unsupported payment provider',
              res.locals.requestId ?? 'unknown',
            ),
          );
        return;
      }

      const paymentProvider = getProvider(provider);
      const paymentService = new PaymentService(paymentProvider);

      await paymentService.handleCallback(
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body),
        headersRecord,
        res,
      );
    } catch (error) {
      const err = error as Error & { code?: string };
      if (err instanceof PaymentProviderError) {
        res.status(502).json(
          errorEnvelope('PAYMENT_GATEWAY_ERROR', err.message, res.locals.requestId ?? 'unknown'),
        );
      } else {
        res.status(500).json(
          errorEnvelope(
            'INTERNAL_SERVER_ERROR',
            'Payment callback failed',
            res.locals.requestId ?? 'unknown',
          ),
        );
      }
    }
  }

  /** GET/POST /api/v1/payments/return/:provider - Browser return from gateway */
  async returnFromGateway(req: Request, res: Response): Promise<void> {
    const { provider } = req.params;
    const orderId = String((req.query.orderId as string) || (req.body?.orderId as string) || '');
    const clientBase = env.CLIENT_APP_URL.replace(/\/+$/, '');

    const redirectToClient = (status: 'success' | 'fail' | 'cancel', reason?: string) => {
      const url = new URL(`${clientBase}/payment-result`);
      if (orderId) url.searchParams.set('orderId', orderId);
      url.searchParams.set('status', status);
      if (reason) url.searchParams.set('reason', reason);
      res.redirect(302, url.toString());
    };

    try {
      if (provider !== 'stripe') {
        redirectToClient('fail', 'invalid_provider');
        return;
      }

      // If it's a cancellation or a failed attempt, don't mark as paid.
      const statusParam = String(req.query.status || req.body?.status || '').toLowerCase();
      if (statusParam === 'cancel') {
        redirectToClient('cancel');
        return;
      }
      if (statusParam === 'fail') {
        redirectToClient('fail', 'payment_not_completed');
        return;
      }

      // Stripe redirects back with `session_id={CHECKOUT_SESSION_ID}` (see
      // success_url in PaymentService). Verify the session directly against
      // Stripe's API — server-side verification, nothing from the browser is
      // trusted, and no webhook tunnel is needed for this path.
      const sessionId = String(req.query.session_id || req.body?.session_id || '');
      if (!sessionId) {
        redirectToClient('fail', 'verification_failed');
        return;
      }

      const stripeProvider = getStripeProvider();
      const paymentService = new PaymentService(stripeProvider);
      const event = await stripeProvider.verifySession(sessionId);

      if (!event.paid) {
        redirectToClient('fail', 'payment_not_completed');
        return;
      }

      const result = await paymentService.applyVerifiedEvent(event);
      const resolvedOrderId = result.orderId || orderId;
      const url = new URL(`${clientBase}/payment-result`);
      if (resolvedOrderId) url.searchParams.set('orderId', resolvedOrderId);
      url.searchParams.set('status', 'success');
      res.redirect(302, url.toString());
    } catch (error) {
      logger.warn(
        { err: (error as Error)?.message },
        'Stripe return verification failed; not marking payment as paid',
      );
      // On verification failure, send to fail page (do not trust as paid).
      redirectToClient('fail', 'verification_failed');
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
          errorEnvelope(
            'ORDER_NOT_FOUND',
            'Associated order not found',
            res.locals.requestId ?? 'unknown',
          ),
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

      res.json(successEnvelope(sanitized));
    } catch {
      res.status(500).json(
        errorEnvelope(
          'INTERNAL_SERVER_ERROR',
          'Failed to fetch payment',
          res.locals.requestId ?? 'unknown',
        ),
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
          errorEnvelope(
            'PAYMENT_NOT_FOUND',
            'No payments accessible for this order',
            res.locals.requestId ?? 'unknown',
          ),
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

      res.json(successEnvelope(sanitized));
    } catch {
      res.status(500).json(
        errorEnvelope(
          'INTERNAL_SERVER_ERROR',
          'Failed to fetch payments',
          res.locals.requestId ?? 'unknown',
        ),
      );
    }
  }

  /** GET /api/v1/payments/mine - Get own payment history */
  async getMine(req: Request, res: Response): Promise<void> {
    try {
      const auth = (req as any).user;

      // Admins can see all payments
      if (auth?.role === 'admin') {
        const all = await Payment.find({}).sort({ createdAt: -1 }).lean();
        const sanitized = all.map((p: any) => ({
          _id: p._id,
          transactionId: p.transactionId,
          amount: p.amount,
          currency: p.currency,
          method: p.method,
          status: p.status,
          providerRef: p.providerRef,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        }));
        res.json(successEnvelope(sanitized));
        return;
      }

      // Buyer orders + orders this user sold. Payments have no sellerId field,
      // so the seller side is resolved through the order (querying Payment for
      // sellerId would be stripped by strictQuery and return every payment).
      const buyerOrders = await Order.find({ buyerId: auth.userId }).select('_id').lean();
      const sellerOrders = await Order.find({ sellerId: auth.userId }).select('_id').lean();

      const orderIds = [...new Set([...buyerOrders, ...sellerOrders].map((o) => String(o._id)))];

      const payments =
        orderIds.length > 0
          ? await Payment.find({ orderId: { $in: orderIds } })
              .sort({ createdAt: -1 })
              .lean()
          : [];

      // Sanitised DTOs: exclude gatewayResponse; unique by _id (one query, so
      // a payment can never be listed twice for a buyer who is also the seller).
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

      res.json(successEnvelope(sanitized));
    } catch {
      res.status(500).json(
        errorEnvelope(
          'INTERNAL_SERVER_ERROR',
          'Failed to fetch own payment history',
          res.locals.requestId ?? 'unknown',
        ),
      );
    }
  }
})();
