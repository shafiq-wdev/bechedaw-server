import { Types } from 'mongoose';
import { Listing } from '../listings/listing.model.js';
import { Order } from '../orders/order.model.js';
import { User } from '../users/user.model.js';
import { Review } from './review.model.js';
import type {
  ReviewContext,
  ReviewListingRecord,
  ReviewOrderEligibilityRecord,
  ReviewOrderRecord,
  ReviewRatingSummaryDto,
  ReviewRecord,
  ReviewUserRecord,
} from './review.types.js';
import type {
  ListAdminReviewsQueryInput,
  ListEntityReviewsQueryInput,
  ListMyReviewsQueryInput,
} from './review.validation.js';

const PUBLIC_LISTING_STATUSES = ['approved', 'active'] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isObjectIdHex(value: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(value);
}

function uniqueObjectIds(values: readonly Types.ObjectId[]): Types.ObjectId[] {
  const unique = new Map<string, Types.ObjectId>();
  for (const value of values) {
    unique.set(value.toHexString(), value);
  }
  return [...unique.values()];
}

function buildReviewSort(sort: 'newest' | 'oldest'): Record<string, 1 | -1> {
  return sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
}

export async function findOrderForReview(
  orderId: Types.ObjectId,
): Promise<ReviewOrderEligibilityRecord | null> {
  return Order.findById(orderId)
    .select({
      _id: 1,
      buyerId: 1,
      sellerId: 1,
      listingId: 1,
      status: 1,
      paymentStatus: 1,
      amount: 1,
      currency: 1,
      createdAt: 1,
      deliveredAt: 1,
      listingSnapshot: 1,
    })
    .lean<ReviewOrderEligibilityRecord | null>()
    .exec();
}

export async function reviewExistsForOrder(orderId: Types.ObjectId): Promise<boolean> {
  const existing = await Review.exists({ orderId });
  return existing !== null;
}

export interface CreateReviewRecordInput {
  orderId: Types.ObjectId;
  reviewerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  rating: number;
  comment?: string;
}

export async function createReviewRecord(input: CreateReviewRecordInput): Promise<ReviewRecord> {
  const created = await Review.create({
    orderId: input.orderId,
    reviewerId: input.reviewerId,
    sellerId: input.sellerId,
    listingId: input.listingId,
    rating: input.rating,
    ...(input.comment !== undefined ? { comment: input.comment } : {}),
  });
  return created.toObject() as ReviewRecord;
}

export async function findPublicSellerForReviews(
  sellerId: Types.ObjectId,
): Promise<{ _id: Types.ObjectId } | null> {
  return User.findOne({
    _id: sellerId,
    role: 'seller',
    sellerStatus: 'approved',
    isBanned: { $ne: true },
  })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();
}

export async function findPublicListingForReviews(
  listingId: Types.ObjectId,
): Promise<{ _id: Types.ObjectId } | null> {
  const listing = await Listing.findOne({
    _id: listingId,
    status: { $in: [...PUBLIC_LISTING_STATUSES] },
    deletedAt: null,
  })
    .select({ _id: 1, sellerId: 1 })
    .lean<{ _id: Types.ObjectId; sellerId: Types.ObjectId } | null>()
    .exec();
  if (listing === null) {
    return null;
  }
  const seller = await findPublicSellerForReviews(listing.sellerId);
  return seller === null ? null : { _id: listing._id };
}

export async function findReviewRecordsByListing(
  listingId: Types.ObjectId,
  query: ListEntityReviewsQueryInput,
): Promise<{ records: ReviewRecord[]; total: number }> {
  return findPublicReviewPage(
    { listingId, isRemoved: { $ne: true } },
    query,
  );
}

export async function findReviewRecordsBySeller(
  sellerId: Types.ObjectId,
  query: ListEntityReviewsQueryInput,
): Promise<{ records: ReviewRecord[]; total: number }> {
  return findPublicReviewPage(
    { sellerId, isRemoved: { $ne: true } },
    query,
  );
}

async function findPublicReviewPage(
  filter: Record<string, unknown>,
  query: ListEntityReviewsQueryInput,
): Promise<{ records: ReviewRecord[]; total: number }> {
  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Review.find(filter)
      .sort(buildReviewSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ReviewRecord[]>()
      .exec(),
    Review.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function findReviewRecordsByReviewer(
  reviewerId: Types.ObjectId,
  query: ListMyReviewsQueryInput,
): Promise<{ records: ReviewRecord[]; total: number }> {
  const filter = { reviewerId, isRemoved: { $ne: true } };
  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Review.find(filter)
      .sort(buildReviewSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ReviewRecord[]>()
      .exec(),
    Review.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

async function resolveAdminReviewSearchIds(trimmedQuery: string): Promise<{
  userIds: Types.ObjectId[];
  listingIds: Types.ObjectId[];
  objectIdMatches: Types.ObjectId[];
}> {
  const pattern = new RegExp(escapeRegex(trimmedQuery), 'i');
  const [users, listings] = await Promise.all([
    User.find({
      $or: [{ name: pattern }, { email: pattern }, { businessName: pattern }],
    })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec(),
    Listing.find({ title: pattern })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec(),
  ]);

  let objectIdMatches: Types.ObjectId[] = [];
  if (isObjectIdHex(trimmedQuery)) {
    const objectId = new Types.ObjectId(trimmedQuery);
    objectIdMatches = [objectId];
  }

  return {
    userIds: users.map((user) => user._id),
    listingIds: listings.map((listing) => listing._id),
    objectIdMatches,
  };
}

export async function findAdminReviewRecords(
  query: ListAdminReviewsQueryInput,
): Promise<{ records: ReviewRecord[]; total: number }> {
  const filter: Record<string, unknown> = {};
  if (query.sellerId !== undefined) {
    filter.sellerId = new Types.ObjectId(query.sellerId);
  }
  if (query.listingId !== undefined) {
    filter.listingId = new Types.ObjectId(query.listingId);
  }
  if (query.reviewerId !== undefined) {
    filter.reviewerId = new Types.ObjectId(query.reviewerId);
  }
  if (query.rating !== undefined) {
    filter.rating = query.rating;
  }

  if (query.q !== undefined && query.q.trim().length > 0) {
    const trimmed = query.q.trim();
    const pattern = new RegExp(escapeRegex(trimmed), 'i');
    const { userIds, listingIds, objectIdMatches } =
      await resolveAdminReviewSearchIds(trimmed);
    const or: Record<string, unknown>[] = [{ comment: pattern }];
    if (userIds.length > 0) {
      or.push({ reviewerId: { $in: userIds } });
      or.push({ sellerId: { $in: userIds } });
    }
    if (listingIds.length > 0) {
      or.push({ listingId: { $in: listingIds } });
    }
    if (objectIdMatches.length > 0) {
      or.push({ _id: objectIdMatches[0] });
      or.push({ orderId: objectIdMatches[0] });
    }
    filter.$or = or;
  }

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Review.find(filter)
      .sort(buildReviewSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ReviewRecord[]>()
      .exec(),
    Review.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function summarizeReviewRatings(
  filter: Record<string, unknown>,
): Promise<ReviewRatingSummaryDto> {
  const rows = await Review.aggregate<{ _id: null; average: number; count: number }>([
    { $match: { ...filter, isRemoved: { $ne: true } } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]).exec();
  const row = rows[0];
  if (row === undefined) {
    return { average: 0, count: 0 };
  }
  return { average: Math.round(row.average * 100) / 100, count: row.count };
}

export async function findReviewRecordById(
  reviewId: Types.ObjectId,
): Promise<ReviewRecord | null> {
  return Review.findById(reviewId).lean<ReviewRecord | null>().exec();
}

export async function softRemoveReviewRecord(
  reviewId: Types.ObjectId,
  removedBy: Types.ObjectId,
): Promise<ReviewRecord | null> {
  return Review.findOneAndUpdate(
    { _id: reviewId, isRemoved: { $ne: true } },
    { $set: { isRemoved: true, removedBy, removedAt: new Date() } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<ReviewRecord | null>()
    .exec();
}

export async function findReviewUsersByIds(
  userIds: readonly Types.ObjectId[],
): Promise<ReviewUserRecord[]> {
  if (userIds.length === 0) {
    return [];
  }
  return User.find({ _id: { $in: userIds } })
    .select({ _id: 1, name: 1, email: 1, businessName: 1, profileImage: 1 })
    .lean<ReviewUserRecord[]>()
    .exec();
}

export async function findReviewListingsByIds(
  listingIds: readonly Types.ObjectId[],
): Promise<ReviewListingRecord[]> {
  if (listingIds.length === 0) {
    return [];
  }
  return Listing.find({ _id: { $in: listingIds } })
    .select({ _id: 1, title: 1, images: 1 })
    .lean<ReviewListingRecord[]>()
    .exec();
}

export async function findReviewOrdersByIds(
  orderIds: readonly Types.ObjectId[],
): Promise<ReviewOrderRecord[]> {
  if (orderIds.length === 0) {
    return [];
  }
  return Order.find({ _id: { $in: orderIds } })
    .select({
      _id: 1,
      status: 1,
      paymentStatus: 1,
      amount: 1,
      currency: 1,
      createdAt: 1,
      deliveredAt: 1,
      listingSnapshot: 1,
    })
    .lean<ReviewOrderRecord[]>()
    .exec();
}

export async function loadReviewContext(
  records: readonly ReviewRecord[],
): Promise<ReviewContext> {
  const userIds = uniqueObjectIds(
    records.flatMap((record) => [record.reviewerId, record.sellerId]),
  );
  const listingIds = uniqueObjectIds(records.map((record) => record.listingId));
  const orderIds = uniqueObjectIds(records.map((record) => record.orderId));

  const [users, listings, orders] = await Promise.all([
    findReviewUsersByIds(userIds),
    findReviewListingsByIds(listingIds),
    findReviewOrdersByIds(orderIds),
  ]);

  return {
    users: new Map(users.map((user) => [user._id.toHexString(), user])),
    listings: new Map(listings.map((listing) => [listing._id.toHexString(), listing])),
    orders: new Map(orders.map((order) => [order._id.toHexString(), order])),
  };
}
