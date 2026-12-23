/** Stored enum values and shared literal types (see docs/database/database-schema.md). */

export const USER_ROLES = ['admin', 'user', 'seller'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const SELLER_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type SellerStatus = (typeof SELLER_STATUSES)[number];

export const LISTING_CONDITIONS = ['new', 'like-new', 'used', 'refurbished'] as const;
export type ListingCondition = (typeof LISTING_CONDITIONS)[number];

export const LISTING_STATUSES = ['pending', 'approved', 'rejected', 'sold', 'active'] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'shipped',
  'delivered',
  'cancelled',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_PAYMENT_STATUSES = ['unpaid', 'paid', 'failed', 'refunded'] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_PROVIDERS = ['sslcommerz', 'stripe'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const SELLER_APPLICATION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type SellerApplicationStatus = (typeof SELLER_APPLICATION_STATUSES)[number];
