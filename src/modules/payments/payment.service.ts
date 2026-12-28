import type { PaymentProvider } from '../../shared/payment-provider.js';
import type { Request, Response } from 'express';
import { Payment } from '../payments/payment.model.js';
import { Order } from '../orders/order.model.js';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';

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
  ): Promise<{ payment: Payment; redirectUrl: string | undefined }> {
    // Generate idempotency key and transaction ID
    const transactionId = `pay__${method}__${Date.now().toString(36)}__${Math.random().toString(36).substring(2, 12)}`;
    const idempotencyKey = `bechedaw__${orderId}__${transactionId}`;

    // Create payment record in 'pending' state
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

    const paymentRecord = await Payment.create(paymentData);

    // Initiate via the provider (may redirect, may return URL)
    let redirectUrl: string | undefined;
    try {
      const result = await this.provider.initiate(
        orderId,
        amount,
        currency,
        { orderId, paymentIntentId: transactionId },
      );
      redirectUrl = result.redirectUrl;
      // Update providerRef if the provider assigned one
      if (result.providerRef && result.providerRef !== paymentRecord.providerRef) {
        await Payment.findByIdAndUpdate(paymentRecord._id, { providerRef: result.providerRef });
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
   * Handle a raw callback from the payment gateway.
   * Verifies the callback, updates payment and order status atomically.
   * Must be called BEFORE global body parsers so req.body is the raw string.
   */
  async handleCallback(
    rawBody: string,
    headers: Record<string, string>,
    res: Response,
  ): Promise<void> {
    let event;
    try {
      event = await this.provider.verifyCallback(rawBody, headers);
    } catch (error) {
      // Provider failed to verify – return 400, do not update DB
      res.status(400).json(
        errorEnvelope(
          'INVALID_CALLBACK',
          (error as Error).message,
          String(res.locals.requestId ?? 'unknown'),
        ),
      );
      return;
    }

    // Idempotency: skip if this transactionId already has a final status
    const existing = await Payment.findOne({ transactionId: event.transactionId });
    if (existing) {
      if (existing.status === 'paid' || existing.status === 'refunded') {
        // Already finalized – acknowledge success
        res.json(successEnvelope({ success: true, data: existing }));
        return;
      }
      if (existing.status === 'failed') {
        // Already failed – acknowledge (no double-failure)
        res.json(successEnvelope({ success: true, data: existing }));
        return;
      }
    }

    // Find the order
    const payment = await Payment.findOne({ transactionId: event.transactionId });
    if (!payment) {
      // No payment record – create a minimal one (upsert semantics)
      await Payment.create({
        transactionId: event.transactionId,
        amount: event.amount,
        currency: event.currency,
        method: 'unknown',
        status: event.status === 'succeeded' ? 'paid' : 'failed',
        providerRef: event.providerRef,
      });
      // We cannot update the order without an orderId; log and return
      res.json(successEnvelope({ success: true, data: { transactionId: event.transactionId } }));
      return;
    }

    const order = await Order.findById(payment.orderId);
    if (!order) {
      res.status(404).json(
        errorEnvelope('ORDER_NOT_FOUND', 'Associated order not found', String(res.locals.requestId ?? 'unknown')),
      );
      return;
    }

    // Amount/currency mismatch check – reject if different from order
    if (event.amount !== order.amount || event.currency !== order.currency) {
      await Payment.findByIdAndUpdate(payment._id, {
        status: 'failed',
        failureReason: 'Amount or currency mismatch',
      });
      res.status(400).json(
        errorEnvelope('AMOUNT_CURRENCY_MISMATCH', 'Payment amount/currency does not match order', String(res.locals.requestId ?? 'unknown')),
      );
      return;
    }

    // Determine new payment status
    const newPaymentStatus = event.status === 'succeeded' ? 'paid' : 'failed';

    // Update payment atomically
    const updatedPayment = await Payment.findByIdAndUpdate(
      payment._id,
      {
        $set: { status: newPaymentStatus, gatewayResponse: { rawBody: rawBody.substring(0, 200) } },
        $setOnInsert: { orderId: payment.orderId, providerRef: event.providerRef },
      },
      { new: true, runValidators: true },
    );

    // Update order paymentStatus only if payment just became paid
    // and order is still in a state that can be updated
    const orderUpdate: Record<string, unknown> = {};
    if (newPaymentStatus === 'paid') {
      orderUpdate.paymentStatus = 'paid';
    } else if (newPaymentStatus === 'failed') {
      // Only mark order as failed if it's still pending/unpaid and not already cancelled/paid
      if (order.paymentStatus === 'unpaid' || order.paymentStatus === 'failed') {
        orderUpdate.paymentStatus = 'failed';
      }
      // If order is already confirmed/paid/cancelled/refunded, leave it unchanged
    }

    if (Object.keys(orderUpdate).length > 0) {
      await Order.findByIdAndUpdate(order._id, orderUpdate);
    }

    res.json(successEnvelope({ success: true, data: updatedPayment }));
  }
}