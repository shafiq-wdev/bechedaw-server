import type {
  AdminReviewDto,
  AdminReviewReviewerSummaryDto,
  MyReviewDto,
  ReviewContext,
  ReviewDto,
  ReviewListingSummaryDto,
  ReviewOrderSummaryDto,
  ReviewPaginationMeta,
  ReviewRatingSummaryDto,
  ReviewRecord,
  ReviewReviewerSummaryDto,
  ReviewSellerSummaryDto,
} from './review.types.js';

function toNullableString(value: string | null | undefined): string | null {
  return value ?? null;
}

function toIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function getReviewerSummary(
  record: ReviewRecord,
  context: ReviewContext,
): ReviewReviewerSummaryDto {
  const reviewer = context.users.get(record.reviewerId.toHexString());
  return {
    id: record.reviewerId.toHexString(),
    name: reviewer?.name ?? 'Unknown user',
    profileImage: toNullableString(reviewer?.profileImage),
  };
}

function getAdminReviewerSummary(
  record: ReviewRecord,
  context: ReviewContext,
): AdminReviewReviewerSummaryDto {
  const reviewer = context.users.get(record.reviewerId.toHexString());
  return {
    ...getReviewerSummary(record, context),
    email: toNullableString(reviewer?.email),
  };
}

function getSellerSummary(record: ReviewRecord, context: ReviewContext): ReviewSellerSummaryDto {
  const seller = context.users.get(record.sellerId.toHexString());
  return {
    id: record.sellerId.toHexString(),
    businessName: seller?.businessName ?? seller?.name ?? null,
  };
}

function getListingSummary(
  record: ReviewRecord,
  context: ReviewContext,
): ReviewListingSummaryDto {
  const order = context.orders.get(record.orderId.toHexString());
  const listing = context.listings.get(record.listingId.toHexString());
  return {
    id: record.listingId.toHexString(),
    title: order?.listingSnapshot?.title ?? listing?.title ?? 'Unavailable listing',
    image: order?.listingSnapshot?.image ?? listing?.images[0] ?? null,
  };
}

function getOrderSummary(
  record: ReviewRecord,
  context: ReviewContext,
): ReviewOrderSummaryDto | null {
  const order = context.orders.get(record.orderId.toHexString());
  if (order === undefined) {
    return null;
  }
  return {
    id: order._id.toHexString(),
    status: order.status,
    paymentStatus: order.paymentStatus,
    amount: order.amount,
    currency: order.currency,
    createdAt: order.createdAt.toISOString(),
    deliveredAt: toIso(order.deliveredAt),
  };
}

export function serializeReview(record: ReviewRecord, context: ReviewContext): ReviewDto {
  return {
    id: record._id.toHexString(),
    orderId: record.orderId.toHexString(),
    rating: record.rating,
    comment: record.comment ?? null,
    createdAt: record.createdAt.toISOString(),
    reviewer: getReviewerSummary(record, context),
    seller: getSellerSummary(record, context),
    listing: getListingSummary(record, context),
  };
}

export function serializeMyReview(record: ReviewRecord, context: ReviewContext): MyReviewDto {
  return {
    ...serializeReview(record, context),
    order: getOrderSummary(record, context),
  };
}

export function serializeAdminReview(
  record: ReviewRecord,
  context: ReviewContext,
): AdminReviewDto {
  const base = serializeReview(record, context);
  return {
    ...base,
    reviewer: getAdminReviewerSummary(record, context),
    order: getOrderSummary(record, context),
    isRemoved: record.isRemoved === true,
    removedBy: record.removedBy?.toHexString() ?? null,
    removedAt: toIso(record.removedAt),
  };
}

export function buildReviewPaginationMeta(
  page: number,
  limit: number,
  total: number,
  summary: ReviewRatingSummaryDto,
): ReviewPaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    summary,
  };
}
