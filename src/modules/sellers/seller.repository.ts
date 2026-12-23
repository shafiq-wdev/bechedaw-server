import type { ClientSession, Types } from 'mongoose';
import { Listing, type Listing as ListingRecord } from '../listings/listing.model.js';
import { Order, type Order as OrderRecord } from '../orders/order.model.js';
import { SellerApplication } from './seller-application.model.js';
import type {
  ListAdminApplicationsQueryInput,
  SubmitSellerApplicationInput,
} from './seller.validation.js';
import type { SellerApplicationRecord } from './seller.types.js';

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function findPendingApplicationByUserId(
  userId: Types.ObjectId,
): Promise<SellerApplicationRecord | null> {
  return SellerApplication.findOne({ userId, status: 'pending' })
    .lean<SellerApplicationRecord | null>()
    .exec();
}

export async function findLatestApplicationByUserId(
  userId: Types.ObjectId,
): Promise<SellerApplicationRecord | null> {
  return SellerApplication.findOne({ userId })
    .sort({ createdAt: -1, _id: -1 })
    .lean<SellerApplicationRecord | null>()
    .exec();
}

export async function findApplicationById(
  applicationId: Types.ObjectId,
  session?: ClientSession,
): Promise<SellerApplicationRecord | null> {
  const query = SellerApplication.findById(applicationId);
  if (session !== undefined) {
    query.session(session);
  }
  return query.lean<SellerApplicationRecord | null>().exec();
}

export async function createSellerApplication(
  data: SubmitSellerApplicationInput & { userId: Types.ObjectId },
): Promise<SellerApplicationRecord> {
  const created = await SellerApplication.create({
    userId: data.userId,
    businessName: data.businessName,
    businessDescription: data.businessDescription,
    nidOrDocument: data.nidOrDocument,
    status: 'pending',
  });
  const record = await findApplicationById(created._id);
  if (record === null) {
    throw new Error('Created seller application could not be reloaded');
  }
  return record;
}

export async function findSellerApplicationRecords(
  query: ListAdminApplicationsQueryInput,
  matchingUserIds: readonly Types.ObjectId[],
): Promise<{ records: SellerApplicationRecord[]; total: number }> {
  const filter: Record<string, unknown> = {};
  if (query.status !== undefined) {
    filter.status = query.status;
  }

  if (query.q !== undefined && query.q.trim().length > 0) {
    const pattern = new RegExp(escapeRegex(query.q.trim()), 'i');
    const or: Record<string, unknown>[] = [
      { businessName: pattern },
      { businessDescription: pattern },
    ];
    if (matchingUserIds.length > 0) {
      or.push({ userId: { $in: matchingUserIds } });
    }
    filter.$or = or;
  }

  const sort: Record<string, 1 | -1> =
    query.sort === 'oldest' ? { createdAt: 1, _id: 1 } : { createdAt: -1, _id: -1 };
  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    SellerApplication.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(query.limit)
      .lean<SellerApplicationRecord[]>()
      .exec(),
    SellerApplication.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function approveSellerApplicationRecord(
  applicationId: Types.ObjectId,
  reviewerId: Types.ObjectId,
  session: ClientSession,
): Promise<SellerApplicationRecord | null> {
  return SellerApplication.findOneAndUpdate(
    { _id: applicationId, status: 'pending' },
    {
      $set: {
        status: 'approved',
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
      },
    },
    { returnDocument: 'after', runValidators: true, session },
  )
    .lean<SellerApplicationRecord | null>()
    .exec();
}

export async function rejectSellerApplicationRecord(
  applicationId: Types.ObjectId,
  reviewerId: Types.ObjectId,
  reason?: string,
): Promise<SellerApplicationRecord | null> {
  const set: Record<string, unknown> = {
    status: 'rejected',
    reviewedBy: reviewerId,
    reviewedAt: new Date(),
  };
  if (reason !== undefined) {
    set.rejectionReason = reason;
  }
  return SellerApplication.findOneAndUpdate(
    { _id: applicationId, status: 'pending' },
    { $set: set },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<SellerApplicationRecord | null>()
    .exec();
}

export async function countListingsBySellerIds(
  sellerIds: readonly Types.ObjectId[],
): Promise<Map<string, number>> {
  if (sellerIds.length === 0) {
    return new Map();
  }
  const rows = await Listing.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { sellerId: { $in: sellerIds }, deletedAt: { $exists: false } } },
    { $group: { _id: '$sellerId', count: { $sum: 1 } } },
  ]).exec();
  return new Map(rows.map((row) => [row._id.toHexString(), row.count]));
}

export async function getPaidSalesTotalsBySellerIds(
  sellerIds: readonly Types.ObjectId[],
): Promise<Map<string, number>> {
  if (sellerIds.length === 0) {
    return new Map();
  }
  const rows = await Order.aggregate<{ _id: Types.ObjectId; total: number }>([
    { $match: { sellerId: { $in: sellerIds }, paymentStatus: 'paid' } },
    { $group: { _id: '$sellerId', total: { $sum: '$amount' } } },
  ]).exec();
  return new Map(rows.map((row) => [row._id.toHexString(), row.total]));
}

export async function countListingsBySeller(sellerId: Types.ObjectId): Promise<number> {
  return Listing.countDocuments({ sellerId, deletedAt: { $exists: false } }).exec();
}

export async function findListingsBySeller(
  sellerId: Types.ObjectId,
  skip: number,
  limit: number,
): Promise<ListingRecord[]> {
  return Listing.find({ sellerId, deletedAt: { $exists: false } })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .lean<ListingRecord[]>()
    .exec();
}

export async function countSalesBySeller(sellerId: Types.ObjectId): Promise<number> {
  return Order.countDocuments({ sellerId }).exec();
}

export async function findSalesBySeller(
  sellerId: Types.ObjectId,
  skip: number,
  limit: number,
): Promise<OrderRecord[]> {
  return Order.find({ sellerId })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .lean<OrderRecord[]>()
    .exec();
}

export interface ListingCardRecord {
  _id: Types.ObjectId;
  title: string;
  images: string[];
}

export async function findListingCardsByIds(
  listingIds: readonly Types.ObjectId[],
): Promise<ListingCardRecord[]> {
  if (listingIds.length === 0) {
    return [];
  }
  return Listing.find({ _id: { $in: listingIds } })
    .select({ _id: 1, title: 1, images: 1 })
    .lean<ListingCardRecord[]>()
    .exec();
}
