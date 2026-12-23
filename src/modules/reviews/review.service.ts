import { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/authorize.js';
import { AppError } from '../../shared/errors.js';
import {
  createReviewRecord,
  findAdminReviewRecords,
  findOrderForReview,
  findPublicListingForReviews,
  findPublicSellerForReviews,
  findReviewRecordById,
  findReviewRecordsByListing,
  findReviewRecordsByReviewer,
  findReviewRecordsBySeller,
  loadReviewContext,
  reviewExistsForOrder,
  softRemoveReviewRecord,
  summarizeReviewRatings,
} from './review.repository.js';
import {
  buildReviewPaginationMeta,
  serializeAdminReview,
  serializeMyReview,
  serializeReview,
} from './review.serializer.js';
import type {
  AdminReviewDto,
  MyReviewDto,
  ReviewDto,
  ReviewListResult,
  ReviewPaginationMeta,
  ReviewRecord,
} from './review.types.js';
import type {
  CreateReviewInput,
  ListAdminReviewsQueryInput,
  ListEntityReviewsQueryInput,
  ListMyReviewsQueryInput,
} from './review.validation.js';

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function notFoundError(): AppError {
  return new AppError(404, 'NOT_FOUND', 'Resource not found');
}

function listingNotFoundError(): AppError {
  return new AppError(404, 'LISTING_NOT_FOUND', 'Listing not found');
}

function reviewExistsError(): AppError {
  return new AppError(409, 'REVIEW_EXISTS', 'This order has already been reviewed');
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function paginationMeta(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

function assertCanParticipateAsBuyer(auth: AuthContext): void {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role === 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
  }
  if (auth.role === 'seller' && auth.sellerStatus !== 'approved') {
    throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
  }
}

function assertAdmin(auth: AuthContext): void {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
  }
}

export async function createReview(
  auth: AuthContext,
  input: CreateReviewInput,
): Promise<ReviewDto> {
  assertCanParticipateAsBuyer(auth);
  const reviewerId = toObjectId(auth.userId);
  const orderId = toObjectId(input.orderId);

  const order = await findOrderForReview(orderId);
  if (order === null) {
    throw notFoundError();
  }
  if (!order.buyerId.equals(reviewerId)) {
    throw new AppError(403, 'NOT_ORDER_BUYER', 'Only the order buyer can review this order');
  }
  if (order.status !== 'delivered') {
    throw new AppError(409, 'ORDER_NOT_DELIVERED', 'Only delivered orders can be reviewed');
  }
  if (await reviewExistsForOrder(orderId)) {
    throw reviewExistsError();
  }

  let record: ReviewRecord;
  try {
    record = await createReviewRecord({
      orderId,
      reviewerId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      rating: input.rating,
      ...(input.comment !== undefined ? { comment: input.comment } : {}),
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw reviewExistsError();
    }
    throw error;
  }

  const context = await loadReviewContext([record]);
  return serializeReview(record, context);
}

export async function listListingReviews(
  listingId: string,
  query: ListEntityReviewsQueryInput,
): Promise<ReviewListResult<ReviewDto, ReviewPaginationMeta>> {
  const id = toObjectId(listingId);
  const listing = await findPublicListingForReviews(id);
  if (listing === null) {
    throw listingNotFoundError();
  }

  const [{ records, total }, summary] = await Promise.all([
    findReviewRecordsByListing(id, query),
    summarizeReviewRatings({ listingId: id }),
  ]);
  const context = await loadReviewContext(records);
  return {
    data: records.map((record) => serializeReview(record, context)),
    meta: buildReviewPaginationMeta(query.page, query.limit, total, summary),
  };
}

export async function listSellerReviews(
  sellerId: string,
  query: ListEntityReviewsQueryInput,
): Promise<ReviewListResult<ReviewDto, ReviewPaginationMeta>> {
  const id = toObjectId(sellerId);
  const seller = await findPublicSellerForReviews(id);
  if (seller === null) {
    throw notFoundError();
  }

  const [{ records, total }, summary] = await Promise.all([
    findReviewRecordsBySeller(id, query),
    summarizeReviewRatings({ sellerId: id }),
  ]);
  const context = await loadReviewContext(records);
  return {
    data: records.map((record) => serializeReview(record, context)),
    meta: buildReviewPaginationMeta(query.page, query.limit, total, summary),
  };
}

export async function listMyReviews(
  auth: AuthContext,
  query: ListMyReviewsQueryInput,
): Promise<ReviewListResult<MyReviewDto>> {
  assertCanParticipateAsBuyer(auth);
  const reviewerId = toObjectId(auth.userId);
  const { records, total } = await findReviewRecordsByReviewer(reviewerId, query);
  const context = await loadReviewContext(records);
  return {
    data: records.map((record) => serializeMyReview(record, context)),
    meta: paginationMeta(query.page, query.limit, total),
  };
}

export async function listAdminReviews(
  auth: AuthContext,
  query: ListAdminReviewsQueryInput,
): Promise<ReviewListResult<AdminReviewDto>> {
  assertAdmin(auth);
  const { records, total } = await findAdminReviewRecords(query);
  const context = await loadReviewContext(records);
  return {
    data: records.map((record) => serializeAdminReview(record, context)),
    meta: paginationMeta(query.page, query.limit, total),
  };
}

export async function removeAdminReview(
  auth: AuthContext,
  reviewId: string,
): Promise<AdminReviewDto> {
  assertAdmin(auth);
  const id = toObjectId(reviewId);
  const adminId = toObjectId(auth.userId);

  const existing = await findReviewRecordById(id);
  if (existing === null) {
    throw notFoundError();
  }

  let record = existing;
  if (existing.isRemoved !== true) {
    const updated = await softRemoveReviewRecord(id, adminId);
    if (updated !== null) {
      record = updated;
    } else {
      const reloaded = await findReviewRecordById(id);
      if (reloaded === null) {
        throw notFoundError();
      }
      record = reloaded;
    }
  }

  const context = await loadReviewContext([record]);
  return serializeAdminReview(record, context);
}
