import type { ClientSession, Types } from 'mongoose';
import type { SellerStatus, UserRole } from '../../shared/domain-enums.js';
import { Listing } from '../listings/listing.model.js';
import { Order, type Order as OrderRecord } from '../orders/order.model.js';
import { Review } from '../reviews/review.model.js';
import { User } from './user.model.js';
import type {
  AdminUserDetailQuery,
  ListAdminUsersQuery,
  ListSellerAccountsQuery,
  SellerAccountListResult,
  SellerRatingSummary,
  UserRecord,
  UserSummary,
} from './user.types.js';

export interface UserProfileUpdate {
  $set?: Record<string, unknown>;
  $unset?: Record<string, 1>;
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function findUserRecordById(
  userId: Types.ObjectId,
  session?: ClientSession,
): Promise<UserRecord | null> {
  const query = User.findById(userId);
  if (session !== undefined) {
    query.session(session);
  }
  return query.lean<UserRecord | null>().exec();
}

export async function findUserRecordByIdAndRole(
  userId: Types.ObjectId,
  role: UserRole,
): Promise<UserRecord | null> {
  return User.findOne({ _id: userId, role }).lean<UserRecord | null>().exec();
}

export async function findSellerAccountRecordById(
  userId: Types.ObjectId,
): Promise<UserRecord | null> {
  return findUserRecordByIdAndRole(userId, 'seller');
}

export async function updateUserProfileRecord(
  userId: Types.ObjectId,
  update: UserProfileUpdate,
): Promise<UserRecord | null> {
  return User.findOneAndUpdate({ _id: userId }, update, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean<UserRecord | null>()
    .exec();
}

export async function updateUserBanRecord(
  userId: Types.ObjectId,
  role: UserRole,
  update: UserProfileUpdate,
): Promise<UserRecord | null> {
  return User.findOneAndUpdate({ _id: userId, role }, update, {
    returnDocument: 'after',
    runValidators: true,
  })
    .lean<UserRecord | null>()
    .exec();
}

export async function promoteUserRecord(userId: Types.ObjectId): Promise<UserRecord | null> {
  return User.findOneAndUpdate(
    { _id: userId, role: 'user' },
    { $set: { role: 'seller', sellerStatus: 'approved' } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<UserRecord | null>()
    .exec();
}

export async function approveSellerApplicantRecord(
  userId: Types.ObjectId,
  session: ClientSession,
): Promise<UserRecord | null> {
  return User.findOneAndUpdate(
    { _id: userId, role: { $in: ['user', 'seller'] } },
    { $set: { role: 'seller', sellerStatus: 'approved' } },
    { returnDocument: 'after', runValidators: true, session },
  )
    .lean<UserRecord | null>()
    .exec();
}

export async function approvePendingSellerAccountRecord(
  userId: Types.ObjectId,
): Promise<UserRecord | null> {
  return User.findOneAndUpdate(
    { _id: userId, role: 'seller', sellerStatus: 'pending' },
    // Include `role` so the model's cross-field sellerStatus validator can see
    // it during update validation (role itself is unchanged by the filter).
    { $set: { role: 'seller', sellerStatus: 'approved' } },
    { returnDocument: 'after', runValidators: true },
  )
    .lean<UserRecord | null>()
    .exec();
}

function buildSearchFilter(q: string | undefined, fields: readonly string[]): object {
  if (q === undefined || q.trim().length === 0) {
    return {};
  }
  const pattern = new RegExp(escapeRegex(q.trim()), 'i');
  return { $or: fields.map((field) => ({ [field]: pattern })) };
}

function buildSort(sort: 'newest' | 'oldest' | 'name'): Record<string, 1 | -1> {
  if (sort === 'oldest') {
    return { createdAt: 1, _id: 1 };
  }
  if (sort === 'name') {
    return { name: 1, _id: 1 };
  }
  return { createdAt: -1, _id: -1 };
}

export async function findAdminUserRecords(
  query: ListAdminUsersQuery,
): Promise<{ records: UserRecord[]; total: number }> {
  const filter = { role: 'user' as const, ...buildSearchFilter(query.q, ['name', 'email']) };
  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    User.find(filter)
      .sort(buildSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<UserRecord[]>()
      .exec(),
    User.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function findSellerAccountRecords(
  query: ListSellerAccountsQuery,
): Promise<SellerAccountListResult> {
  const filter: { role: 'seller'; sellerStatus?: SellerStatus } & object = {
    role: 'seller',
    ...buildSearchFilter(query.q, ['name', 'email', 'businessName']),
  };
  if (query.sellerStatus !== undefined) {
    filter.sellerStatus = query.sellerStatus;
  }
  const skip = (query.page - 1) * query.limit;
  const [records, total] = await Promise.all([
    User.find(filter)
      .sort(buildSort(query.sort))
      .skip(skip)
      .limit(query.limit)
      .lean<UserRecord[]>()
      .exec(),
    User.countDocuments(filter).exec(),
  ]);
  return { records, total };
}

export async function findUserSummariesByIds(
  ids: readonly Types.ObjectId[],
): Promise<UserSummary[]> {
  if (ids.length === 0) {
    return [];
  }
  const records = await User.find({ _id: { $in: ids } })
    .select({ _id: 1, name: 1, email: 1, profileImage: 1 })
    .lean<{ _id: Types.ObjectId; name: string; email: string; profileImage?: string | null }[]>()
    .exec();
  return records.map((record) => ({
    id: record._id.toHexString(),
    name: record.name,
    email: record.email,
    profileImage: record.profileImage ?? null,
  }));
}

export async function findUserIdsByIdentifierQuery(q: string): Promise<Types.ObjectId[]> {
  if (q.trim().length === 0) {
    return [];
  }
  const pattern = new RegExp(escapeRegex(q.trim()), 'i');
  const records = await User.find({ $or: [{ name: pattern }, { email: pattern }] })
    .select({ _id: 1 })
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();
  return records.map((record) => record._id);
}

export async function countOrdersByBuyerIds(
  buyerIds: readonly Types.ObjectId[],
): Promise<Map<string, number>> {
  if (buyerIds.length === 0) {
    return new Map();
  }
  const rows = await Order.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { buyerId: { $in: buyerIds } } },
    { $group: { _id: '$buyerId', count: { $sum: 1 } } },
  ]).exec();
  return new Map(rows.map((row) => [row._id.toHexString(), row.count]));
}

export async function countOrdersByBuyer(buyerId: Types.ObjectId): Promise<number> {
  return Order.countDocuments({ buyerId }).exec();
}

export async function findOrdersByBuyer(
  buyerId: Types.ObjectId,
  skip: number,
  limit: number,
): Promise<OrderRecord[]> {
  return Order.find({ buyerId })
    .sort({ createdAt: -1, _id: -1 })
    .skip(skip)
    .limit(limit)
    .lean<OrderRecord[]>()
    .exec();
}

export async function getSellerRating(userId: Types.ObjectId): Promise<SellerRatingSummary> {
  const rows = await Review.aggregate<{ average: number; count: number }>([
    { $match: { sellerId: userId, isRemoved: { $ne: true } } },
    { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]).exec();
  const row = rows[0];
  if (row === undefined) {
    return { average: 0, count: 0 };
  }
  return { average: Math.round(row.average * 100) / 100, count: row.count };
}

export interface OrderSellerCard {
  _id: Types.ObjectId;
  name: string;
  businessName?: string | null;
  profileImage?: string | null;
}

export async function findOrderSellerCards(
  sellerIds: readonly Types.ObjectId[],
): Promise<OrderSellerCard[]> {
  if (sellerIds.length === 0) {
    return [];
  }
  return User.find({ _id: { $in: sellerIds } })
    .select({ _id: 1, name: 1, businessName: 1, profileImage: 1 })
    .lean<OrderSellerCard[]>()
    .exec();
}

export interface OrderListingCard {
  _id: Types.ObjectId;
  title: string;
  images: string[];
}

export async function findOrderListingCards(
  listingIds: readonly Types.ObjectId[],
): Promise<OrderListingCard[]> {
  if (listingIds.length === 0) {
    return [];
  }
  return Listing.find({ _id: { $in: listingIds } })
    .select({ _id: 1, title: 1, images: 1 })
    .lean<OrderListingCard[]>()
    .exec();
}

export async function findReviewedOrderIds(
  orderIds: readonly Types.ObjectId[],
): Promise<Set<string>> {
  if (orderIds.length === 0) {
    return new Set();
  }
  const rows = await Review.find({
    orderId: { $in: orderIds },
    isRemoved: { $ne: true },
  })
    .select({ orderId: 1 })
    .lean<{ orderId: Types.ObjectId }[]>()
    .exec();
  return new Set(rows.map((row) => row.orderId.toHexString()));
}

export async function countOrdersForUserDetail(
  buyerId: Types.ObjectId,
  query: AdminUserDetailQuery,
): Promise<{ total: number; orders: OrderRecord[] }> {
  const skip = (query.ordersPage - 1) * query.ordersLimit;
  const [total, orders] = await Promise.all([
    countOrdersByBuyer(buyerId),
    findOrdersByBuyer(buyerId, skip, query.ordersLimit),
  ]);
  return { total, orders };
}
