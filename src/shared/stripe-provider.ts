/**
 * Stripe payment provider implementation.
 *
 * Wraps the `stripe` package to satisfy the `PaymentProvider` interface.
 * - `initiate()`: Creates a Stripe Checkout Session, returns `{ providerRef, transactionId, redirectUrl }`.
 * - `verifyCallback()`: Verifies Stripe webhook signature via `stripe.webhooks.constructEvent()`,
 *   then normalizes the response to `{ status, transactionId, providerRef, amount, currency }`.
 * - `refund()`: Calls `stripe.refunds.create()` to initiate a refund.
 *
 * Idempotency is handled by the service layer (dedupe on `transactionId` + partial
 * unique index on `payments` collection).
 */

import type { PaymentProvider } from './payment-provider.js';
import { PaymentProviderError } from './payment-provider.js';
import Stripe from 'stripe';

export interface StripeCallbackEvent {
  status: 'succeeded' | 'failed';
  transactionId: string;
  providerRef: string;
  amount: number;
  currency: string;
}

/**
 * Stripe payment provider.
 */
export class StripeProvider implements PaymentProvider {
  private stripe: Stripe;
  private webhookSecret: string;

  /**
   * @param secretKey     Stripe secret key (sk_test_* or sk_live_*)
   * @param webhookSecret Stripe webhook signing secret (whsec_*)
   */
  constructor(secretKey: string, webhookSecret: string) {
    if (!secretKey || secretKey.includes('your_stripe_secret_key')) {
      throw new PaymentProviderError(
        'Stripe is not configured: set STRIPE_SECRET_KEY in server/.env (get a test key from https://dashboard.stripe.com/test/apikeys)',
      );
    }
    // No explicit apiVersion: the installed stripe package pins a compatible one.
    this.stripe = new Stripe(secretKey);
    this.webhookSecret = webhookSecret;
  }

  /**
   * Initiate a payment with Stripe.
   *
   * Creates a Stripe Checkout Session in `payment` mode. The `redirectUrl`
   * is the Checkout Session URL that the buyer should be redirected to.
   *
   * @param orderId     Associated order ID
   * @param amount      Amount to charge (derived from DB, not trusted from frontend)
   * @param currency    3-letter currency code (e.g. `USD`, `BDT`)
   * @param metadata    Additional metadata including `orderId`, `paymentIntentId`
   * @returns           `{ providerRef, transactionId, redirectUrl }`
   */
  async initiate(
    orderId: string,
    amount: number,
    currency: string,
    metadata: Record<string, string>,
  ): Promise<{ providerRef: string; transactionId: string; redirectUrl?: string }> {
    const transactionId = metadata.paymentIntentId || `pay__stripe__${Date.now().toString(36)}__${Math.random().toString(36).substring(2, 12)}`;

    // Stripe amounts are in cents (smallest currency unit)
    const unitAmount = Math.round(amount * 100);

    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [
          {
            price_data: {
              currency: currency.toLowerCase(),
              product_data: {
                name: metadata.product_name || 'Order payment',
                description: `Order ${orderId}`,
              },
              unit_amount: unitAmount,
            },
            quantity: 1,
          },
        ],
        mode: 'payment',
        success_url: metadata.success_url || '',
        cancel_url: metadata.cancel_url || '',
        metadata: {
          orderId,
          transactionId,
          ...metadata,
        },
        payment_intent_data: {
          metadata: {
            orderId,
            transactionId,
          },
        },
      });
    } catch (error) {
      const stripeError = error as { message?: string; type?: string; code?: string };
      throw new PaymentProviderError(
        `Stripe could not start the payment: ${stripeError.message ?? 'unknown error'}` +
          (stripeError.type ? ` (${stripeError.type}${stripeError.code ? `/${stripeError.code}` : ''})` : ''),
      );
    }

    const result: { providerRef: string; transactionId: string; redirectUrl?: string } = {
      providerRef: session.id,
      transactionId,
    };
    if (session.url) {
      result.redirectUrl = session.url;
    }
    return result;
  }

  /**
   * Verify a raw webhook body from Stripe.
   *
   * Stripe sends webhooks with a `Stripe-Signature` header. We verify
   * using `stripe.webhooks.constructEvent()`, then normalize the response.
   *
   * @param rawBody  The raw webhook body string (before JSON parsing)
   * @param headers  The request headers (must include `stripe-signature`)
   * @returns        Normalized event or throws if verification fails
   */
  async verifyCallback(
    rawBody: string,
    headers: Record<string, string>,
  ): Promise<StripeCallbackEvent> {
    const signature = headers['stripe-signature'];
    if (!signature) {
      throw new Error('Stripe callback: missing stripe-signature header');
    }

    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.webhookSecret);
    } catch (error) {
      throw new Error(`Stripe webhook verification failed: ${(error as Error).message}`);
    }

    let normalizedStatus: 'succeeded' | 'failed' = 'failed';
    let normalizedAmount = 0;
    let normalizedCurrency = '';
    let normalizedProviderRef = event.id;

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        normalizedStatus = session.payment_status === 'paid' ? 'succeeded' : 'failed';
        normalizedAmount = session.amount_total ? session.amount_total / 100 : 0;
        normalizedCurrency = session.currency?.toUpperCase() ?? '';
        normalizedProviderRef = session.id;
        break;
      }
      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        normalizedStatus = 'failed';
        normalizedAmount = paymentIntent.amount ? paymentIntent.amount / 100 : 0;
        normalizedCurrency = paymentIntent.currency?.toUpperCase() ?? '';
        normalizedProviderRef = paymentIntent.id;
        break;
      }
      default:
        // Unknown event type - treat as failed
        normalizedStatus = 'failed';
        break;
    }

    const transactionId =
      (event.data.object as { metadata?: { transactionId?: string } })?.metadata?.transactionId ||
      event.id;

    return {
      status: normalizedStatus,
      transactionId,
      providerRef: normalizedProviderRef,
      amount: normalizedAmount,
      currency: normalizedCurrency,
    };
  }

  /**
   * Verify a Stripe Checkout Session directly with Stripe's API.
   *
   * Used on the browser return flow (success_url): the buyer is redirected
   * back with `session_id={CHECKOUT_SESSION_ID}`, and we confirm with Stripe
   * that the session was actually paid before marking anything as paid.
   * This is a server-side verification against Stripe — nothing from the
   * browser is trusted.
   */
  async verifySession(sessionId: string): Promise<StripeCallbackEvent & { paid: boolean }> {
    if (!sessionId.startsWith('cs_')) {
      throw new PaymentProviderError('Invalid Stripe Checkout Session reference');
    }

    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.checkout.sessions.retrieve(sessionId);
    } catch (error) {
      throw new PaymentProviderError(
        `Stripe session verification failed: ${(error as Error).message}`,
      );
    }

    const metadata = session.metadata ?? {};
    const paid = session.payment_status === 'paid';
    return {
      paid,
      status: paid ? 'succeeded' : 'failed',
      transactionId: metadata.transactionId || session.id,
      providerRef: session.id,
      amount: session.amount_total != null ? session.amount_total / 100 : 0,
      currency: session.currency ? session.currency.toUpperCase() : '',
    };
  }

  /**
   * Initiate a refund for a payment.
   *
   * Calls Stripe's refund API.
   *
   * @param paymentId  The payment's providerRef (Stripe Checkout Session ID or PaymentIntent ID)
   * @param amount     The refund amount
   * @returns          { refundRef, refundedAt, amount }
   */
  async refund(
    paymentId: string,
    amount: number,
  ): Promise<{ refundRef: string; refundedAt: Date; amount: number }> {
    // Stripe amounts are in cents
    const unitAmount = Math.round(amount * 100);

    const refund = await this.stripe.refunds.create({
      payment_intent: paymentId,
      amount: unitAmount,
    });

    return {
      refundRef: refund.id,
      refundedAt: new Date(refund.created * 1000),
      amount: refund.amount / 100,
    };
  }
}
