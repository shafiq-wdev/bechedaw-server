import { Types } from 'mongoose';
import type { ListingStatus, SellerStatus, UserRole } from '../../shared/domain-enums.js';
import { Category } from '../categories/category.model.js';
import { Order } from '../orders/order.model.js';
import { Review } from '../reviews/review.model.js';
import { User } from '../users/user.model.js';
import { Listing } from './listing.model.js';
import type {
  ListingCategoryRecord,
  ListingContext,
  ListingRecord,
  ListingSellerRecord,
  ListingUpdate,
  SellerRatingSummary,
} from './listing.types.js';
import type {
  ListAdminListingsQueryInput,
  ListPublicListingsQueryInput,
  ListSellerListingsQueryInput,
} from './listing.validation.js';

export const PUBLIC_LISTING_STATUSES: readonly ListingStatus[] = ['approved', 'active'];

export function isPublicListingStatus(status: ListingStatus): boolean {
  return PUBLIC_LISTING_STATUSES.includes(status);
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function uniqueObjectIds(values: readonly Types.ObjectId[]): Types.ObjectId[] {
  const unique = new Map<string, Types.ObjectId>();
  for (const value of values) {
    unique.set(value.toHexString(), value);
  }
  return [...unique.values()];
}

async function findBannedSellerIds(): Promise<Types.ObjectId[]> {
  const records = await User.find({ isBanned: true })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();
  return records.map((record) => record._id);
}

async function buildPublicListingFilter(): Promise<Record<string, unknown>> {
  const bannedSellerIds = await findBannedSellerIds();
  return {
    status: { $in: [...PUBLIC_LISTING_STATUSES] },
    deletedAt: null,
    ...(bannedSellerIds.length > 0 ? { sellerId: { $nin: bannedSellerIds } } : {}),
  };
}

function applyTextSearchFilter(filter: Record<string, unknown>, q: string | undefined): void {
  if (q === undefined || q.trim().length === 0) {
    return;
  }
  const pattern = new RegExp(escapeRegex(q.trim()), 'i');
  filter.$or = [{ title: pattern }, { description: pattern }];
}

function buildPriceFilter(minPrice: number | undefined, maxPrice: number | undefined) {
  if (minPrice === undefined && maxPrice === undefined) {
    return undefined;
  }
  const range: Record<string, number> = {};
  if (minPrice !== undefined) {
    range.$gte = minPrice;
  }
  if (maxPrice !== undefined) {
    range.$lte = maxPrice;
  }
  return range;
}

function buildPublicSort(sort: ListPublicListingsQueryInput['sort']) {
  if (sort === 'price_asc') {
    return { price: 1 as const, _id: 1 as const };
  }
  if (sort === 'price_desc') {
    return { price: -1 as const, _id: -1 as const };
  }
  if (sort === 'popular') {
    return { views: -1 as const, _id: -1 as const };
  }
  return { createdAt: -1 as const, _id: -1 as const };
}

function buildSellerSort(
  sort: ListSellerListingsQueryInput['sort'] | ListAdminListingsQueryInput['sort'],
) {
  if (sort === 'oldest') {
    return { createdAt: 1 as const, _id: 1 as const };
  }
  if (sort === 'price_asc') {
    return { price: 1 as const, _id: 1 as const };
  }
  if (sort === 'price_desc') {
    return { price: -1 as const, _id: -1 as const };
  }
  if (sort === 'views') {
    return { views: -1 as const, _id: -1 as const };
  }
  return { createdAt: -1 as const, _id: -1 as const };
}

export async function findPublicListingRecords(
  query: ListPublicListingsQueryInput,
): Promise<{ records: ListingRecord[]; total: number }> {
  const filter = await buildPublicListingFilter();

  applyTextSearchFilter(filter, query.q);
  if (query.category !== undefined) {
    filter.categoryId = new Types.ObjectId(query.category);
  }
  const priceRange = buildPriceFilter(query.minPrice, query.maxPrice);
  if (priceRange !== undefined) {
    filter.price = priceRange;
  }
  if (query.condition !== undefined) {
    filter.condition = query.condition;
  }
  if (query.location !== undefined && query.location.trim().length > 0) {
    filter.location = new RegExp(escapeRegex(query.location.trim()), 'i');
  }

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Listing.find(filter)
      .sort(buildPublicSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ListingRecord[]>()
      .exec(),
    Listing.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

/**
 * Re-validate candidate listing ids against the public catalogue filter
 * (approved/active, not deleted, seller not banned). Used by the AI assistant
 * before any listing card reaches the client.
 */
export async function findPublicListingRecordsByIds(
  listingIds: readonly Types.ObjectId[],
): Promise<ListingRecord[]> {
  if (listingIds.length === 0) {
    return [];
  }
  const filter = {
    ...(await buildPublicListingFilter()),
    _id: { $in: [...listingIds] },
  };
  return Listing.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(listingIds.length)
    .lean<ListingRecord[]>()
    .exec();
}

export async function findFeaturedListingRecords(limit: number): Promise<ListingRecord[]> {
  const filter = {
    ...(await buildPublicListingFilter()),
    isFeatured: true,
  };
  return Listing.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean<ListingRecord[]>()
    .exec();
}

export async function findSellerListingRecords(
  sellerId: Types.ObjectId,
  query: ListSellerListingsQueryInput,
): Promise<{ records: ListingRecord[]; total: number }> {
  const filter: Record<string, unknown> = {
    sellerId,
    deletedAt: null,
  };
  if (query.status !== undefined) {
    filter.status = query.status;
  }
  applyTextSearchFilter(filter, query.q);

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Listing.find(filter)
      .sort(buildSellerSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ListingRecord[]>()
      .exec(),
    Listing.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

async function findSellerIdsMatchingSearch(pattern: RegExp): Promise<Types.ObjectId[]> {
  const records = await User.find({
    $or: [{ name: pattern }, { email: pattern }, { businessName: pattern }],
  })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();
  return records.map((record) => record._id);
}

export async function findAdminListingRecords(
  query: ListAdminListingsQueryInput,
): Promise<{ records: ListingRecord[]; total: number }> {
  const filter: Record<string, unknown> = {};
  if (query.status !== undefined) {
    filter.status = query.status;
  }
  if (query.categoryId !== undefined) {
    filter.categoryId = new Types.ObjectId(query.categoryId);
  }
  if (query.sellerId !== undefined) {
    filter.sellerId = new Types.ObjectId(query.sellerId);
  }

  if (query.q !== undefined && query.q.trim().length > 0) {
    const pattern = new RegExp(escapeRegex(query.q.trim()), 'i');
    const matchingSellerIds = await findSellerIdsMatchingSearch(pattern);
    filter.$or = [
      { title: pattern },
      { description: pattern },
      ...(matchingSellerIds.length > 0 ? [{ sellerId: { $in: matchingSellerIds } }] : []),
    ];
  }

  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    Listing.find(filter)
      .sort(buildSellerSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<ListingRecord[]>()
      .exec(),
    Listing.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function findListingRecordById(
  listingId: Types.ObjectId,
): Promise<ListingRecord | null> {
  return Listing.findById(listingId).lean<ListingRecord | null>().exec();
}

export async function findOwnedListingRecordById(
  listingId: Types.ObjectId,
  sellerId: Types.ObjectId,
): Promise<ListingRecord | null> {
  return Listing.findOne({ _id: listingId, sellerId, deletedAt: null })
    .lean<ListingRecord | null>()
    .exec();
}

export async function findListingCategoriesByIds(
  categoryIds: readonly Types.ObjectId[],
): Promise<ListingCategoryRecord[]> {
  if (categoryIds.length === 0) {
    return [];
  }
  return Category.find({ _id: { $in: categoryIds } })
    .select({ _id: 1, name: 1 })
    .lean<ListingCategoryRecord[]>()
    .exec();
}

export async function findListingSellersByIds(
  sellerIds: readonly Types.ObjectId[],
): Promise<ListingSellerRecord[]> {
  if (sellerIds.length === 0) {
    return [];
  }
  return User.find({ _id: { $in: sellerIds } })
    .select({
      _id: 1,
      name: 1,
      email: 1,
      businessName: 1,
      profileImage: 1,
      address: 1,
      isBanned: 1,
    })
    .lean<ListingSellerRecord[]>()
    .exec();
}

export async function findSellerRatingsByIds(
  sellerIds: readonly Types.ObjectId[],
): Promise<Map<string, SellerRatingSummary>> {
  if (sellerIds.length === 0) {
    return new Map();
  }
  const rows = await Review.aggregate<{ _id: Types.ObjectId; average: number; count: number }>([
    { $match: { sellerId: { $in: sellerIds }, isRemoved: { $ne: true } } },
    { $group: { _id: '$sellerId', average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]).exec();
  return new Map(
    rows.map((row) => [
      row._id.toHexString(),
      { average: Math.round(row.average * 100) / 100, count: row.count },
    ]),
  );
}

export async function loadListingContext(
  records: readonly ListingRecord[],
): Promise<ListingContext> {
  const categoryIds = uniqueObjectIds(records.map((record) => record.categoryId));
  const sellerIds = uniqueObjectIds(records.map((record) => record.sellerId));
  const [categories, sellers, ratings] = await Promise.all([
    findListingCategoriesByIds(categoryIds),
    findListingSellersByIds(sellerIds),
    findSellerRatingsByIds(sellerIds),
  ]);
  return {
    categories: new Map(categories.map((category) => [category._id.toHexString(), category])),
    sellers: new Map(sellers.map((seller) => [seller._id.toHexString(), seller])),
    ratings,
  };
}

export async function findActiveListingCategoryById(
  categoryId: Types.ObjectId,
): Promise<{ _id: Types.ObjectId } | null> {
  return Category.findOne({ _id: categoryId, isActive: true })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId } | null>()
    .exec();
}

export interface ListingSellerEligibilityRecord {
  _id: Types.ObjectId;
  role: UserRole;
  sellerStatus?: SellerStatus | null;
  isBanned: boolean;
}

export async function findListingSellerEligibilityById(
  sellerId: Types.ObjectId,
): Promise<ListingSellerEligibilityRecord | null> {
  return User.findById(sellerId)
    .select({ _id: 1, role: 1, sellerStatus: 1, isBanned: 1 })
    .lean<ListingSellerEligibilityRecord | null>()
    .exec();
}

export async function createListingRecord(data: {
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: Types.ObjectId;
  condition: ListingRecord['condition'];
  location: string;
  sellerId: Types.ObjectId;
}): Promise<ListingRecord> {
  const created = await Listing.create({
    ...data,
    status: 'pending',
    isFeatured: false,
    views: 0,
  });
  const record = await findListingRecordById(created._id);
  if (record === null) {
    throw new Error('Created listing could not be reloaded');
  }
  return record;
}

export async function updateListingRecord(
  listingId: Types.ObjectId,
  update: ListingUpdate,
): Promise<ListingRecord | null> {
  return Listing.findOneAndUpdate({ _id: listingId, deletedAt: null }, update, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean<ListingRecord | null>()
    .exec();
}

export async function updatePendingListingRecord(
  listingId: Types.ObjectId,
  update: ListingUpdate,
): Promise<ListingRecord | null> {
  return Listing.findOneAndUpdate({ _id: listingId, status: 'pending', deletedAt: null }, update, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean<ListingRecord | null>()
    .exec();
}

export async function softDeleteListingRecord(
  listingId: Types.ObjectId,
  deletedBy: Types.ObjectId,
  extraSet: Record<string, unknown> = {},
): Promise<ListingRecord | null> {
  return Listing.findOneAndUpdate(
    { _id: listingId, deletedAt: null },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy,
        isFeatured: false,
        ...extraSet,
      },
    },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<ListingRecord | null>()
    .exec();
}

export async function hardDeleteOwnedListingRecord(
  listingId: Types.ObjectId,
  sellerId: Types.ObjectId,
): Promise<boolean> {
  const deleted = await Listing.findOneAndDelete({
    _id: listingId,
    sellerId,
    deletedAt: null,
  })
    .lean<ListingRecord | null>()
    .exec();
  return deleted !== null;
}

export async function incrementListingViews(listingId: Types.ObjectId): Promise<number | null> {
  const updated = await Listing.findOneAndUpdate(
    {
      _id: listingId,
      deletedAt: null,
      status: { $in: [...PUBLIC_LISTING_STATUSES] },
    },
    { $inc: { views: 1 } },
    { returnDocument: 'after' },
  )
    .select({ _id: 1, views: 1 })
    .lean<{ _id: Types.ObjectId; views: number } | null>()
    .exec();
  return updated?.views ?? null;
}

export async function isListingInUserWishlist(
  userId: Types.ObjectId,
  listingId: Types.ObjectId,
): Promise<boolean> {
  const result = await User.exists({ _id: userId, wishlist: listingId });
  return result !== null;
}

export async function hasBlockingOrderForListing(listingId: Types.ObjectId): Promise<boolean> {
  const result = await Order.exists({
    listingId,
    status: { $in: ['confirmed', 'shipped', 'delivered'] },
  });
  return result !== null;
}

export async function hasAnyOrderForListing(listingId: Types.ObjectId): Promise<boolean> {
  const result = await Order.exists({ listingId });
  return result !== null;
}
