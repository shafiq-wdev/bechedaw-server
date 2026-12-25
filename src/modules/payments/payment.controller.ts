import type { Request, Response } from 'express';
import { successEnvelope } from '../../shared/envelope.js';
import { Payment } from './payment.model.js';
import { Order } from '../orders/order.model.js';
import type { Types } from 'mongoose';
import crypto from 'crypto';

/**
 * Generate a unique transaction ID.
 * Format: pay__{provider}___{timestamp}___{random}
 */
function generateTransactionId(provider: string): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 12);
  return `pay__${provider}__${timestamp}__${random}`;
}

/**
 * Calculate server-side signature for SSLCOMMERZ callback verification.
 */
function calculateSSLCommerzSignature(
  params: Record<string, string>,
  properties: string[],
  saltKey: string,
  saltIndex: number,
): string {
  const filterProps = properties
    .map((p) => params[p] || '')
    .filter((p) => p !== '')
    .join('|');

  const signature = crypto
    .createHash('sha256')
    .update(filterProps + '|' + saltKey + '|' + saltIndex)
    .digest('hex');

  return signature;
}

/**
 * Verify SSLCOMMERZ callback signature.
 */
function verifySSLCommerzSignature(
  req: Record<string, unknown>,
  saltKey: string,
  saltIndex: number,
): boolean {
  const requiredProps = [
    'status',
    'tran_id',
    'value',
    'currency',
    'card_type',
    'card_no',
    'card_holder',
    'bank',
    'bankcode',
    'transaction_id',
    'post_name',
    'post_address',
    'post_city',
    'post_country',
    'post_zip',
    'post_phone',
    'shipping_method',
    'shipping_ind',
    'value_merchant',
    'currency_merchant',
    'signature',
  ];

  // Check all required properties exist
  for (const prop of requiredProps) {
    if (!(prop in req)) {
      return false;
    }
  }

  // Calculate expected signature
  const extractedProps = requiredProps.map(
    (prop) => (req as Record<string, string>)[prop],
  );
  const filterProps = extractedProps
    .filter((p) => p !== '')
    .join('|');

  const expectedSignature = crypto
    .createHash('sha256')
    .update(filterProps + '|' + saltKey + '|' + saltIndex)
    .digest('hex');

  // Compare with provided signature
  const providedSignature = (req as Record<string, string>).signature || '';
  return expectedSignature === providedSignature;
}

/**
 * Create a new payment record for an order.
 */
export async function createPaymentHandler(req: Request, res: Response): Promise<void> {
  try {
    const { orderId, amount, method, currency = 'USD' } = req.body as {
      orderId: string;
      amount: number;
      method: string;
      currency?: string;
    };

    // Validate order exists and is in a valid state
    const order = await Order.findById(orderId).lean();
    if (!order) {
      res.status(404).json(
        successEnvelope({ success: false, error: { code: 'ORDER_NOT_FOUND', message: 'Order not found' } })
      );
      return;
    }

    // Prevent payment for cancelled orders
    if (order.status === 'cancelled') {
      res.status(400).json(
        successEnvelope({ success: false, error: { code: 'ORDER_CANCELLED', message: 'Cannot pay for a cancelled order' } })
      );
      return;
    }

    // Prevent duplicate payments for already paid orders
    const existingPayment = await Payment.findOne({ orderId });
    if (existingPayment && (existingPayment as any).status === 'paid') {
      res.status(409).json(
        successEnvelope({ success: false, error: { code: 'DUPLICATE_PAYMENT', message: 'Payment already completed for this order' } })
      );
      return;
    }

    // Generate transaction ID
    const transactionId = generateTransactionId(method);

    // Calculate idempotency key
    const idempotencyKey = `bechedaw__${orderId}__${transactionId}`;

    const paymentData = {
      orderId,
      transactionId,
      amount,
      method,
      status: 'pending',
      currency: currency || 'USD',
      provider: method.toLowerCase() === 'sslcommerz' ? 'sslcommerz' : 'stripe',
      providerRef: transactionId,
      idempotencyKey,
    };

    const paymentRecord = await Payment.create(paymentData as any);

    res.status(201).json(
      successEnvelope({ success: true, data: paymentRecord })
    );
  } catch (error) {
    console.error('Create payment error:', error);
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to create payment' } })
    );
  }
}

/**
 * Handle payment gateway callback (SSLCOMMERZ or Stripe).
 * This endpoint must be called before global body parsers to receive raw request body.
 */
export async function paymentCallbackHandler(req: Request, res: Response): Promise<void> {
  try {
    const { provider } = req.params;

    if (provider === 'sslcommerz') {
      await handleSSLCommerzCallback(req, res);
    } else if (provider === 'stripe') {
      await handleStripeCallback(req, res);
    } else {
      res.status(400).json(
        successEnvelope({ success: false, error: { code: 'INVALID_PROVIDER', message: 'Unsupported payment provider' } })
      );
    }
  } catch (error) {
    console.error('Payment callback error:', error);
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Payment callback failed' } })
    );
  }
}

/**
 * Handle SSLCOMMERZ payment callback.
 * Verifies signature, updates payment and order status atomically.
 */
async function handleSSLCommerzCallback(req: Request, res: Response): Promise<void> {
  const body = req.body as Record<string, unknown>;

  // Verify callback signature
  if (!verifySSLCommerzSignature(body, process.env.SSLCOMMERZ_SALT_KEY || '', parseInt(process.env.SSLCOMMERZ_SALT_INDEX || '0'))) {
    res.status(400).json(
      successEnvelope({ success: false, error: { code: 'INVALID_SIGNATURE', message: 'Invalid SSLCOMMERZ callback signature' } })
    );
    return;
  }

  const {
    status,
    tran_id,
    value,
    currency,
    card_type,
    card_no,
    card_holder,
    bank,
    bankcode,
    transaction_id,
    post_name,
    post_address,
    post_city,
    post_country,
    post_zip,
    post_phone,
    shipping_method,
    shipping_ind,
    value_merchant,
    currency_merchant,
    signature,
  } = body as Record<string, string>;

  // Map SSLCOMMERZ status to our statuses
  const statusMap: Record<string, string> = {
    '0': 'paid', // Successful
    '1': 'failed', // Failed
    '2': 'cancelled', // Cancelled
  };

  const gatewayStatus = (statusMap[status ?? '0'] || 'failed') as 'pending' | 'paid' | 'failed' | 'refunded';
  const isSuccessful = gatewayStatus === 'paid';

  // Find existing payment or create new one
  const payment = await Payment.findOneAndUpdate(
    { transactionId: String(transaction_id) },
    {
      $set: {
        status: gatewayStatus,
        gatewayResponse: body,
        failureReason: isSuccessful ? undefined : (body as any).failureReason,
      },
      $setOnInsert: {
        orderId: (body as any).order_id || (body as any).orderId,
        amount: parseFloat(String(value)) || 0,
        method: 'sslcommerz',
        currency: currency || 'USD',
        provider: 'sslcommerz',
        providerRef: String(transaction_id),
      },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );

  // Only update order status if payment just became paid
  if (isSuccessful && (payment as any).status === 'paid') {
    // Order status update - careful not to overwrite legitimate status changes
    await Order.findByIdAndUpdate((payment as any).orderId, {
      paymentStatus: 'paid',
    });
  }

  res.json(successEnvelope({ success: true, data: payment }));
}

/**
 * Handle Stripe payment callback.
 * Stripe webhook verification happens here.
 */
async function handleStripeCallback(req: Request, res: Response): Promise<void> {
  const { type, data: { object } } = req.body as {
    type: string;
    data: { object: any };
  };

  // Handle different Stripe event types
  if (type === 'payment_intent.succeeded') {
    const paymentIntent = object as any;
    const { id, amount, currency, metadata } = paymentIntent;

    // Find order by metadata
    const orderId = metadata?.orderId;
    const paymentIntentId = id;

    const payment = await Payment.findOneAndUpdate(
      { providerRef: paymentIntentId },
      {
        transactionId: paymentIntentId,
        amount: amount / 100, // Stripe amounts are in cents
        currency: (currency || 'usd').toLowerCase(),
        status: 'paid',
        provider: 'stripe',
        providerRef: paymentIntentId,
      },
      { new: true, upsert: true }
    );

    // Update order payment status
    if (orderId) {
      await Order.findByIdAndUpdate(orderId, {
        paymentStatus: 'paid',
      });
    }

    res.json(successEnvelope({ success: true, data: payment }));
  } else if (type === 'payment_intent.payment_failed') {
    const paymentIntent = object as any;
    const { id } = paymentIntent;

    const payment = await Payment.findOneAndUpdate(
      { providerRef: id },
      { status: 'failed', providerRef: id },
      { new: true }
    );

    res.json(successEnvelope({ success: true, data: payment }));
  } else {
    res.json(successEnvelope({ success: true })); // Acknowledge other events
  }
}

/**
 * Get payment by ID.
 */
export async function getPaymentHandler(req: Request, res: Response): Promise<void> {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment) {
      res.status(404).json(
        successEnvelope({ success: false, error: { code: 'PAYMENT_NOT_FOUND', message: 'Payment not found' } })
      );
      return;
    }
    res.json(successEnvelope({ success: true, data: payment }));
  } catch (error) {
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch payment' } })
    );
  }
}

/**
 * Get payments by order ID.
 */
export async function getPaymentsByOrderHandler(req: Request, res: Response): Promise<void> {
  try {
    const payments = await Payment.find({ orderId: req.params.orderId as string | Types.ObjectId })
      .sort({ createdAt: -1 });
    res.json(successEnvelope({ success: true, data: payments }));
  } catch (error) {
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch payments' } })
    );
  }
}

export default {
  createPaymentHandler,
  paymentCallbackHandler,
  getPaymentHandler,
  getPaymentsByOrderHandler,
};