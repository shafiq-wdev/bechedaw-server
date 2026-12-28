/**
 * Normalized payment provider interface.
 * Implementations: SSLCommerz (primary), Stripe (alternate), Fake (testing).
 *
 * Verified events normalize to: { status: 'succeeded' | 'failed', transactionId, providerRef, amount, currency }
 * Raw-body handling: SSLCommerz exact form parsing, Stripe signature-verified webhook.
 * Idempotency: provider-driven keys; service layer dedupes by transactionId + partial unique index.
 */

export interface PaymentProvider {
  /**
   * Initiate a new payment for an order.
   * Returns { providerRef, transactionId, redirectUrl }.
   * The caller should redirect the buyer to redirectUrl.
   */
  initiate(
    orderId: string,
    amount: number,
    currency: string,
    metadata: Record<string, string>,
  ): Promise<{ providerRef: string; transactionId: string; redirectUrl?: string }>;

  /**
   * Verify a raw callback body from the gateway.
   * Returns normalized event or throws if invalid.
   * SSLCommerz: expects form-encoded body fields.
   * Stripe: expects signed webhook payload (verification done upstream).
   */
  verifyCallback(
    rawBody: string,
    headers: Record<string, string>,
  ): Promise<{
    status: 'succeeded' | 'failed';
    transactionId: string;
    providerRef: string;
    amount: number;
    currency: string;
  }>;

  /**
   * Optional: Refund a payment.
   * Returns { refundRef, refundedAt, amount }.
   */
  refund(paymentId: string, amount: number): Promise<{ refundRef: string; refundedAt: Date; amount: number }>;
}

/**
 * Error thrown when a payment provider is misconfigured or unavailable.
 * Translates to 502 PAYMENT_GATEWAY_ERROR.
 */
export class PaymentProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}

/**
 * Fallback/no-op provider used when no payment configuration is present.
 * All operations fail safely with PaymentProviderError.
 */
export class FakePaymentProvider implements PaymentProvider {
  async initiate(
    _orderId: string,
    _amount: number,
    _currency: string,
    _metadata: Record<string, string>,
  ): Promise<{ providerRef: string; transactionId: string; redirectUrl?: string }> {
    throw new PaymentProviderError('Payment gateway not configured');
  }

  async verifyCallback(
    _rawBody: string,
    _headers: Record<string, string>,
  ): Promise<{
    status: 'succeeded' | 'failed';
    transactionId: string;
    providerRef: string;
    amount: number;
    currency: string;
  }> {
    throw new PaymentProviderError('Payment gateway not configured');
  }

  async refund(_paymentId: string, _amount: number): Promise<{ refundRef: string; refundedAt: Date; amount: number }> {
    throw new PaymentProviderError('Payment gateway not configured');
  }
}