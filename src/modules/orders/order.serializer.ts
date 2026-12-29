import type { PaginationMeta } from '../users/user.types.js';
import type { ShippingAddress } from './order.model.js';
import type {
  OrderBuyerSummaryDto,
  OrderContext,
  OrderDetailDto,
  OrderListingSnapshotDto,
  OrderListingSummaryDto,
  OrderPaymentRecord,
  OrderPaymentSummaryDto,
  OrderRecord,
  OrderReviewSummaryDto,
  OrderSellerSummaryDto,
  OrderSummaryDto,
  SellerOrderSummaryDto,
} from './order.types.js';

export type OrderDetailViewer = 'buyer' | 'seller';

function toNullableString(value: string | null | undefined): string | null {
  return value ?? null;
}

function toIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

function getListingSummary(record: OrderRecord, context: OrderContext): OrderListingSummaryDto {
  const snapshot = record.listingSnapshot;
  const listing = context.listings.get(record.listingId.toHexString());
  return {
    id: record.listingId.toHexString(),
    title: snapshot?.title ?? listing?.title ?? 'Unavailable listing',
    image: snapshot?.image ?? listing?.images[0] ?? null,
  };
}

function getSellerSummary(record: OrderRecord, context: OrderContext): OrderSellerSummaryDto {
  const seller = context.sellers.get(record.sellerId.toHexString());
  return {
    id: record.sellerId.toHexString(),
    businessName: seller?.businessName ?? seller?.name ?? null,
    profileImage: toNullableString(seller?.profileImage),
  };
}

function getBuyerSummary(record: OrderRecord, context: OrderContext): OrderBuyerSummaryDto {
  const buyer = context.buyers.get(record.buyerId.toHexString());
  return {
    id: record.buyerId.toHexString(),
    name: buyer?.name ?? 'Unknown user',
    profileImage: toNullableString(buyer?.profileImage),
    phone: toNullableString(buyer?.phone),
  };
}

function getShippingAddress(record: OrderRecord): ShippingAddress {
  const address = record.shippingAddress;
  const normalized: ShippingAddress = {
    fullName: address.fullName,
    phone: address.phone,
    line1: address.line1,
    city: address.city,
  };
  if (address.area !== undefined) {
    normalized.area = address.area;
  }
  if (address.postalCode !== undefined) {
    normalized.postalCode = address.postalCode;
  }
  if (address.notes !== undefined) {
    normalized.notes = address.notes;
  }
  return normalized;
}

function getListingSnapshot(
  record: OrderRecord,
  context: OrderContext,
): OrderListingSnapshotDto | null {
  const snapshot = record.listingSnapshot;
  if (snapshot !== undefined) {
    return {
      title: snapshot.title,
      image: snapshot.image,
      price: snapshot.price,
      condition: snapshot.condition,
      categoryId: snapshot.categoryId.toHexString(),
      categoryName: snapshot.categoryName ?? null,
    };
  }

  const listing = context.listings.get(record.listingId.toHexString());
  if (listing === undefined) {
    return null;
  }
  return {
    title: listing.title,
    image: listing.images[0] ?? '',
    price: listing.price,
    condition: listing.condition,
    categoryId: listing.categoryId.toHexString(),
    categoryName: null,
  };
}

function getPaymentSummary(
  payment: OrderPaymentRecord | null,
  orderCurrency: string,
): OrderPaymentSummaryDto | null {
  if (payment === null) {
    return null;
  }
  const paidAt =
    payment.paidAt ??
    (payment.status === 'paid' || payment.status === 'refunded'
      ? (payment.updatedAt ?? payment.createdAt)
      : undefined);
  return {
    id: payment._id.toHexString(),
    transactionId: payment.transactionId,
    amount: payment.amount,
    currency: payment.currency ?? orderCurrency,
    method: payment.method,
    status: payment.status,
    paidAt: toIso(paidAt),
    refundedAt: toIso(payment.refundedAt),
    createdAt: payment.createdAt.toISOString(),
  };
}

function getReviewSummary(
  record: OrderRecord,
  context: OrderContext,
): OrderReviewSummaryDto | null {
  const review = context.reviews.get(record._id.toHexString());
  if (review === undefined) {
    return null;
  }
  return {
    id: review._id.toHexString(),
    rating: review.rating,
    comment: review.comment ?? null,
    createdAt: review.createdAt.toISOString(),
  };
}

export function serializeOrderSummary(record: OrderRecord, context: OrderContext): OrderSummaryDto {
  const hasReview = context.reviews.has(record._id.toHexString());
  return {
    id: record._id.toHexString(),
    listing: getListingSummary(record, context),
    seller: getSellerSummary(record, context),
    amount: record.amount,
    currency: record.currency,
    status: record.status,
    paymentStatus: record.paymentStatus,
    canDeliver: record.status === 'shipped',
    canReview: record.status === 'delivered' && !hasReview,
    hasReview,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function serializeSellerOrderSummary(
  record: OrderRecord,
  context: OrderContext,
): SellerOrderSummaryDto {
  return {
    id: record._id.toHexString(),
    listing: getListingSummary(record, context),
    buyer: getBuyerSummary(record, context),
    amount: record.amount,
    currency: record.currency,
    status: record.status,
    paymentStatus: record.paymentStatus,
    canShip: record.status === 'confirmed' && record.paymentStatus === 'paid',
    canDeliver: record.status === 'shipped' && record.paymentStatus === 'paid',
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function serializeOrderDetail(
  record: OrderRecord,
  context: OrderContext,
  payment: OrderPaymentRecord | null,
  viewer: OrderDetailViewer,
): OrderDetailDto {
  const summary = serializeOrderSummary(record, context);
  const isBuyer = viewer === 'buyer';
  const isSeller = viewer === 'seller';
  const paymentUnsettled =
    record.status === 'pending' &&
    (record.paymentStatus === 'unpaid' || record.paymentStatus === 'failed');

  return {
    ...summary,
    buyer: getBuyerSummary(record, context),
    listingSnapshot: getListingSnapshot(record, context),
    shippingAddress: getShippingAddress(record),
    timeline: {
      createdAt: record.createdAt.toISOString(),
      confirmedAt: toIso(record.confirmedAt),
      shippedAt: toIso(record.shippedAt),
      deliveredAt: toIso(record.deliveredAt),
      cancelledAt: toIso(record.cancelledAt),
      refundedAt: toIso(record.refundedAt),
    },
    payment: getPaymentSummary(payment, record.currency),
    review: getReviewSummary(record, context),
    cancellationReason: record.cancellationReason ?? null,
    refundReason: record.refundReason ?? null,
    canPay: isBuyer && paymentUnsettled,
    canCancel: isBuyer && paymentUnsettled,
    canDeliver: record.status === 'shipped' && record.paymentStatus === 'paid',
    canReview: isBuyer && record.status === 'delivered' && !summary.hasReview,
    canShip: isSeller && record.status === 'confirmed' && record.paymentStatus === 'paid',
  };
}
