import type { PaymentProvider } from '../../shared/payment-provider.js';
import type { Request, Response } from 'express';
import { Payment, PAYMENT_PROVIDERS } from '../payments/payment.model.js';
import { Order } from '../orders/order.model.js';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { env } from '../../config/env.js';

export class PaymentService {
  constructor(public provider: PaymentProvider) {}

  /**
   * Create a new payment record and initiate the gateway.
   * Meant to be called from the controller after order creation.
   */
  async createAndInitiate(
    orderId: string,
    amount: number,
    method: string,
    currency: string,
    _req: Request,
  ): Promise<{ payment: any; redirectUrl: string | undefined }> {
    // Prevent duplicate successful payments for the same order.
    const existingPaid = await Payment.findOne({ orderId, status: 'paid' }).lean();
    if (existingPaid) {
      const err = new Error('Payment already completed for this order');
      (err as any).code = 'PAYMENT_ALREADY_PAID';
      throw err;
    }

    // Reuse an existing pending payment so repeated "Pay now" clicks do not
    // create duplicate pending records for the same order.
    let paymentRecord = await Payment.findOne({ orderId, status: 'pending' }).sort({
      createdAt: -1,
    });

    let transactionId: string;
    let idempotencyKey: string;

    if (paymentRecord) {
      // Retry of an unfinished payment: keep the same transaction id.
      transactionId = paymentRecord.transactionId;
      idempotencyKey =
        paymentRecord.idempotencyKey ?? `bechedaw__${orderId}__${transactionId}`;

      // Older pending records may have been created for a previous provider;
      // keep method/provider in sync with the provider being used now.
      const updates: Record<string, unknown> = {};
      if (paymentRecord.method !== method) updates.method = method;
      if (method === 'stripe' && paymentRecord.provider !== 'stripe') {
        updates.provider = 'stripe';
      }
      if (Object.keys(updates).length > 0) {
        await Payment.findByIdAndUpdate(paymentRecord._id, updates);
        Object.assign(paymentRecord as unknown as Record<string, unknown>, updates);
      }
    } else {
      // Generate idempotency key and transaction ID
      transactionId = `pay__${method}__${Date.now().toString(36)}__${Math.random().toString(36).substring(2, 12)}`;
      idempotencyKey = `bechedaw__${orderId}__${transactionId}`;

      const paymentData: Record<string, unknown> = {
        orderId,
        transactionId,
        amount,
        method,
        status: 'pending',
        currency,
        providerRef: transactionId,
        idempotencyKey,
      };
      if ((PAYMENT_PROVIDERS as readonly string[]).includes(method)) {
        paymentData.provider = method;
      }

      // Create payment record in 'pending' state
      paymentRecord = await Payment.create(paymentData);
    }

    // Build callback/return URLs for the gateway.
    const apiBase = env.API_BASE_URL.replace(/\/+$/, '');
    const clientBase = env.CLIENT_APP_URL.replace(/\/+$/, '');
    // Stripe appends the session id to the success URL so we can verify it server-side.
    const sessionRef =
      method === 'stripe' ? '&session_id={CHECKOUT_SESSION_ID}' : '';
    const successUrl = `${apiBase}/api/v1/payments/return/${method}?status=success&orderId=${encodeURIComponent(orderId)}&tran_id=${encodeURIComponent(transactionId)}${sessionRef}`;
    const failUrl = `${apiBase}/api/v1/payments/return/${method}?status=fail&orderId=${encodeURIComponent(orderId)}&tran_id=${encodeURIComponent(transactionId)}`;
    const cancelUrl = `${apiBase}/api/v1/payments/return/${method}?status=cancel&orderId=${encodeURIComponent(orderId)}&tran_id=${encodeURIComponent(transactionId)}`;
    const ipnUrl = `${apiBase}/api/v1/payments/callback/${method}`;

    // Initiate via the provider (may redirect, may return URL)
    let redirectUrl: string | undefined;
    try {
      const result = await this.provider.initiate(orderId, amount, currency, {
        orderId,
        paymentIntentId: transactionId,
        success_url: successUrl,
        fail_url: failUrl,
        cancel_url: cancelUrl,
        ipn_url: ipnUrl,
        product_name: 'Bechedaw order payment',
        product_category: 'general',
        product_profile: 'general',
        cus_name: 'Customer',
        cus_email: 'customer@example.com',
        cus_add1: 'Dhaka',
        cus_city: 'Dhaka',
        cus_state: 'Dhaka',
        cus_postcode: '1000',
        cus_country: 'Bangladesh',
        cus_phone: '01700000000',
        ship_name: 'Customer',
        ship_add1: 'Dhaka',
        ship_city: 'Dhaka',
        ship_state: 'Dhaka',
        ship_postcode: '1000',
        ship_country: 'Bangladesh',
        // include client base for providers that may need it
        client_base: clientBase,
      });
      redirectUrl = result.redirectUrl;
      // Update providerRef if the provider assigned one
      if (result.providerRef && result.providerRef !== paymentRecord.providerRef) {
        await Payment.findByIdAndUpdate(paymentRecord._id, { providerRef: result.providerRef });
        // Keep the returned record in sync with the DB.
        (paymentRecord as { providerRef?: string }).providerRef = result.providerRef;
      }
    } catch (providerError) {
      // Payment initiation failed – mark payment as failed
      await Payment.findByIdAndUpdate(paymentRecord._id, {
        status: 'failed',
        failureReason: (providerError as Error).message,
      });
      throw providerError;
    }

    return { payment: paymentRecord, redirectUrl };
  }

  /**
   * Verify and process a raw callback from the payment gateway.
   * Returns the updated payment record (or existing one for idempotent replays).
   */
  async processCallback(
    rawBody: string,
    headers: Record<string, string>,
  ): Promise<{ payment: any; orderId?: string; alreadyFinalized?: boolean }> {
    let event;
    try {
      event = await this.provider.verifyCallback(rawBody, headers);
    } catch (error) {
      const err = new Error((error as Error).message || 'Invalid callback');
      (err as any).code = 'INVALID_CALLBACK';
      throw err;
    }

    return this.applyVerifiedEvent(event, rawBody);
  }

  /**
   * Apply an already server-side-verified provider event to the payment and
   * order records. Used by both the webhook flow and the browser return flow
   * (Stripe Checkout Session verified directly against Stripe's API).
   * Idempotent: replaying a finalized transaction is a no-op.
   */
  async applyVerifiedEvent(
    event: {
      status: 'succeeded' | 'failed';
      transactionId: string;
      providerRef: string;
      amount: number;
      currency: string;
    },
    rawBody = '',
  ): Promise<{ payment: any; orderId?: string; alreadyFinalized?: boolean }> {
    // Idempotency: skip if this transactionId already has a final status
    const existing = await Payment.findOne({ transactionId: event.transactionId });
    if (existing) {
      if (existing.status === 'paid' || existing.status === 'refunded' || existing.status === 'failed') {
        return { payment: existing, orderId: existing.orderId?.toString(), alreadyFinalized: true };
      }
    }

    // Find the payment record
    const payment = await Payment.findOne({ transactionId: event.transactionId });
    if (!payment) {
      // No payment record – create a minimal one (upsert semantics)
      const created = await Payment.create({
        transactionId: event.transactionId,
        amount: event.amount,
        currency: event.currency,
        method: 'unknown',
        status: event.status === 'succeeded' ? 'paid' : 'failed',
        providerRef: event.providerRef,
      });
      return { payment: created };
    }

    const order = await Order.findById(payment.orderId);
    if (!order) {
      const err = new Error('Associated order not found');
      (err as any).code = 'ORDER_NOT_FOUND';
      throw err;
    }

    // Amount/currency mismatch check – reject if different from order.
    // Amounts are compared with a small tolerance (provider amounts can be
    // fractional after unit conversion); currency is compared case-insensitively.
    const amountMatches =
      Number.isFinite(event.amount) && Math.abs(event.amount - order.amount) < 0.01;
    const currencyMatches =
      !event.currency ||
      event.currency.toUpperCase() === (order.currency ?? '').toUpperCase();
    if (!amountMatches || !currencyMatches) {
      await Payment.findByIdAndUpdate(payment._id, {
        status: 'failed',
        failureReason: 'Amount or currency mismatch',
      });
      const err = new Error('Payment amount/currency does not match order');
      (err as any).code = 'AMOUNT_CURRENCY_MISMATCH';
      throw err;
    }

    // Determine new payment status
    const newPaymentStatus = event.status === 'succeeded' ? 'paid' : 'failed';

    // Update payment atomically
    const updatedPayment = await Payment.findByIdAndUpdate(
      payment._id,
      {
        $set: {
          status: newPaymentStatus,
          gatewayResponse: { rawBody: rawBody.substring(0, 200) },
          providerRef: event.providerRef ?? payment.providerRef,
        },
      },
      { new: true, runValidators: true },
    );

    // Update order paymentStatus/status only if payment just became paid
    const orderUpdate: Record<string, unknown> = {};
    if (newPaymentStatus === 'paid') {
      orderUpdate.paymentStatus = 'paid';
      // Only confirm pending orders (do not overwrite cancelled/refunded etc.)
      if (order.status === 'pending') {
        orderUpdate.status = 'confirmed';
      }
    } else if (newPaymentStatus === 'failed') {
      // Only mark order as failed if it's still pending/unpaid and not already cancelled/paid
      if (order.paymentStatus === 'unpaid' || order.paymentStatus === 'failed') {
        orderUpdate.paymentStatus = 'failed';
      }
    }

    if (Object.keys(orderUpdate).length > 0) {
      await Order.findByIdAndUpdate(order._id, orderUpdate);
    }

    return { payment: updatedPayment, orderId: order._id.toString() };
  }

  /**
   * Handle a raw callback from the payment gateway.
   * Verifies the callback, updates payment and order status atomically.
   * Must be called BEFORE global body parsers so req.body is the raw string.
   */
  async handleCallback(
    rawBody: string,
    headers: Record<string, string>,
    res: Response,
  ): Promise<void> {
    try {
      const result = await this.processCallback(rawBody, headers);
      res.json(successEnvelope(result.payment));
    } catch (error) {
      const err = error as Error & { code?: string };
      const code = err.code || 'INVALID_CALLBACK';
      const status =
        code === 'ORDER_NOT_FOUND' ? 404 : code === 'AMOUNT_CURRENCY_MISMATCH' ? 400 : 400;
      res.status(status).json(
        errorEnvelope(code, err.message, String(res.locals.requestId ?? 'unknown')),
      );
    }
  }
}
