import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { PaymentService } from './payment.service.js';
import { FakePaymentProvider, PaymentProviderError } from '../../shared/payment-provider.js';

import { Payment } from '../payments/payment.model.js';
import { Types } from 'mongoose';

export default new (class PaymentController {
  constructor(public service: PaymentService = new PaymentService(new FakePaymentProvider())) {}

  /** POST /api/v1/payments/initiate - Create payment and initiate gateway */
  async initiate(req: Request, res: Response): Promise<void> {
    try {
      const { orderId, amount, method, currency = 'USD' } = req.body as {
        orderId: string;
        amount: number;
        method: string;
        currency?: string;
      };

      const { payment, redirectUrl } = await this.service.createAndInitiate(
        orderId,
        amount,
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
      const payment = await Payment.findById(req.params.id);
      if (!payment) {
        res.status(404).json(
          errorEnvelope('PAYMENT_NOT_FOUND', 'Payment not found', res.locals.requestId ?? 'unknown'),
        );
        return;
      }
      res.json(successEnvelope({ success: true, data: payment }));
    } catch {
      // $FlowFixate no-unused-vars
      res.status(500).json(
        errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch payment', res.locals.requestId ?? 'unknown'),
      );
    }
  }

  /** GET /api/v1/payments/order/:orderId - Get payments by order ID */
  async getByOrder(req: Request, res: Response): Promise<void> {
    try {
      const orderId = req.params.orderId as string | undefined;
      const mongooseId = orderId ? new Types.ObjectId(orderId) : new Types.ObjectId();
      const payments = await Payment.find({ orderId: mongooseId })
        .sort({ createdAt: -1 });
      res.json(successEnvelope({ success: true, data: payments }));
    } catch {
      // $FlowFixate no-unused-vars
      res.status(500).json(
        errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch payments', res.locals.requestId ?? 'unknown'),
      );
    }
  }
})();