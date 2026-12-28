import { Types, type ClientSession } from 'mongoose';
import type { Order as OrderRecord } from '../orders/order.model.js';
import { AppError } from '../../shared/errors.js';
import type { AuthContext } from '../../middleware/authorize.js';
import {
  approvePendingSellerAccountRecord,
  approveSellerApplicantRecord,
  countOrdersByBuyerIds,
  countOrdersForUserDetail,
  findAdminUserRecords,
  findOrderListingCards,
  findOrderSellerCards,
  findReviewedOrderIds,
  findSellerAccountRecordById,
  findSellerAccountRecords,
  findUserIdsByIdentifierQuery,
  findUserRecordById,
  findUserRecordByIdAndRole,
  findUserSummariesByIds,
  getSellerRating,
  promoteUserRecord,
  updateUserBanRecord,
  updateUserProfileRecord,
  type UserProfileUpdate,
} from './user.repository.js';
import {
  buildPaginationMeta,
  serializeAdminUserDetail,
  serializeAdminUserSummary,
  serializeOrderSummary,
  serializeUserProfile,
  type OrderSummaryContext,
} from './user.serializer.js';
import type {
  AdminUserDetailQuery,
  AdminUserDetailResponse,
  BanUserInput,
  ListAdminUsersQuery,
  ListSellerAccountsQuery,
  PaginationMeta,
  SellerAccountListResult,
  UserProfileDto,
  UserRecord,
  UserSummary,
} from './user.types.js';
import type {
  AdminUserDetailQueryInput,
  BanUserBodyInput,
  ListAdminUsersQueryInput,
  PromoteUserBodyInput,
  UpdateMyProfileInput,
  UpdateSellerProfileInput,
} from './user.validation.js';

function uniqueObjectIds(values: readonly Types.ObjectId[]): Types.ObjectId[] {
  const unique = new Map<string, Types.ObjectId>();
  for (const value of values) {
    unique.set(value.toHexString(), value);
  }
  return [...unique.values()];
}

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function requireProfileRecord(record: UserRecord | null): UserRecord {
  if (record === null) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return record;
}

function buildBanUpdate(record: UserRecord, input: BanUserInput): UserProfileUpdate {
  const set: Record<string, unknown> = { isBanned: input.banned };
  const unset: Record<string, 1> = {};

  if (input.banned) {
    if (record.bannedAt === undefined || record.bannedAt === null) {
      set.bannedAt = new Date();
    }
    if (input.reason !== undefined) {
      set.banReason = input.reason;
    }
  } else {
    unset.bannedAt = 1;
    unset.banReason = 1;
  }

  const update: UserProfileUpdate = { $set: set };
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }
  return update;
}

async function buildOrderContextMap(
  orders: readonly OrderRecord[],
): Promise<Map<string, OrderSummaryContext>> {
  const sellerIds = uniqueObjectIds(orders.map((order) => order.sellerId));
  const listingIds = uniqueObjectIds(orders.map((order) => order.listingId));
  const orderIds = orders.map((order) => order._id);

  const [sellers, listings, reviewed] = await Promise.all([
    findOrderSellerCards(sellerIds),
    findOrderListingCards(listingIds),
    findReviewedOrderIds(orderIds),
  ]);

  const sellerMap = new Map(sellers.map((seller) => [seller._id.toHexString(), seller]));
  const listingMap = new Map(listings.map((listing) => [listing._id.toHexString(), listing]));

  const contexts = new Map<string, OrderSummaryContext>();
  for (const order of orders) {
    const seller = sellerMap.get(order.sellerId.toHexString());
    const listing = listingMap.get(order.listingId.toHexString());
    contexts.set(order._id.toHexString(), {
      seller,
      listing,
      hasReview: reviewed.has(order._id.toHexString()),
    });
  }
  return contexts;
}

export async function getMyProfile(auth: AuthContext): Promise<UserProfileDto> {
  const record = requireProfileRecord(await findUserRecordById(toObjectId(auth.userId)));
  const rating = await getSellerRating(record._id);
  return serializeUserProfile(record, rating);
}

export async function updateMyProfile(
  auth: AuthContext,
  input: UpdateMyProfileInput,
): Promise<UserProfileDto> {
  const set: Record<string, string> = {};
  const unset: Record<string, 1> = {};

  if (input.name !== undefined) {
    set.name = input.name;
  }
  if (input.profileImage === null) {
    unset.profileImage = 1;
  } else if (input.profileImage !== undefined) {
    set.profileImage = input.profileImage;
  }
  if (input.phone === null) {
    unset.phone = 1;
  } else if (input.phone !== undefined) {
    set.phone = input.phone;
  }
  if (input.address === null) {
    unset.address = 1;
  } else if (input.address !== undefined) {
    set.address = input.address;
  }

  const update: UserProfileUpdate = {};
  if (Object.keys(set).length > 0) {
    update.$set = set;
  }
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }

  const updated = await updateUserProfileRecord(toObjectId(auth.userId), update);
  const record = requireProfileRecord(updated);
  const rating = await getSellerRating(record._id);
  return serializeUserProfile(record, rating);
}

export async function updateSellerProfile(
  auth: AuthContext,
  input: UpdateSellerProfileInput,
): Promise<UserProfileDto> {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role !== 'seller' || auth.sellerStatus !== 'approved') {
    throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
  }

  const set: Record<string, string> = {};
  const unset: Record<string, 1> = {};

  if (input.businessName === null) {
    unset.businessName = 1;
  } else if (input.businessName !== undefined) {
    set.businessName = input.businessName;
  }
  if (input.businessDescription === null) {
    unset.businessDescription = 1;
  } else if (input.businessDescription !== undefined) {
    set.businessDescription = input.businessDescription;
  }
  if (input.phone === null) {
    unset.phone = 1;
  } else if (input.phone !== undefined) {
    set.phone = input.phone;
  }
  if (input.profileImage === null) {
    unset.profileImage = 1;
  } else if (input.profileImage !== undefined) {
    set.profileImage = input.profileImage;
  }
  if (input.address === null) {
    unset.address = 1;
  } else if (input.address !== undefined) {
    set.address = input.address;
  }

  const update: UserProfileUpdate = {};
  if (Object.keys(set).length > 0) {
    update.$set = set;
  }
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }

  const updated = await updateUserProfileRecord(toObjectId(auth.userId), update);
  const record = requireProfileRecord(updated);
  const rating = await getSellerRating(record._id);
  return serializeUserProfile(record, rating);
}

export async function listAdminUsers(
  query: ListAdminUsersQueryInput,
): Promise<{ data: ReturnType<typeof serializeAdminUserSummary>[]; meta: PaginationMeta }> {
  const { records, total } = await findAdminUserRecords(query as ListAdminUsersQuery);
  const counts = await countOrdersByBuyerIds(records.map((record) => record._id));
  return {
    data: records.map((record) =>
      serializeAdminUserSummary(record, counts.get(record._id.toHexString()) ?? 0),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getAdminUserDetail(
  userId: string,
  query: AdminUserDetailQueryInput,
): Promise<AdminUserDetailResponse> {
  const id = toObjectId(userId);
  const record = await findUserRecordByIdAndRole(id, 'user');
  if (record === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const { total, orders } = await countOrdersForUserDetail(id, query as AdminUserDetailQuery);
  const contexts = await buildOrderContextMap(orders);

  return {
    user: serializeAdminUserDetail(record, total),
    orders: orders.map((order) => {
      const context = contexts.get(order._id.toHexString());
      return serializeOrderSummary(order, context ?? { hasReview: false });
    }),
    ordersMeta: buildPaginationMeta(query.ordersPage, query.ordersLimit, total),
  };
}

export async function banAdminUser(
  userId: string,
  input: BanUserBodyInput,
): Promise<ReturnType<typeof serializeAdminUserDetail>> {
  const id = toObjectId(userId);
  const existing = await findUserRecordByIdAndRole(id, 'user');
  if (existing === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const updated = await updateUserBanRecord(id, 'user', buildBanUpdate(existing, input));
  if (updated === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const counts = await countOrdersByBuyerIds([id]);
  return serializeAdminUserDetail(updated, counts.get(id.toHexString()) ?? 0);
}

export async function promoteAdminUser(
  userId: string,
  _input: PromoteUserBodyInput,
): Promise<ReturnType<typeof serializeAdminUserDetail>> {
  const id = toObjectId(userId);
  const existing = await findUserRecordById(id);
  if (existing === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  if (existing.role !== 'user') {
    throw new AppError(409, 'USER_NOT_PROMOTABLE', 'Only user accounts can be promoted to seller');
  }

  const updated = await promoteUserRecord(id);
  if (updated === null) {
    const current = await findUserRecordById(id);
    if (current === null) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    throw new AppError(409, 'USER_NOT_PROMOTABLE', 'Only user accounts can be promoted to seller');
  }

  const counts = await countOrdersByBuyerIds([id]);
  return serializeAdminUserDetail(updated, counts.get(id.toHexString()) ?? 0);
}

/** Cross-module read helper: basic applicant/user summaries for DTO composition. */
export async function getUserSummariesByIds(
  ids: readonly (Types.ObjectId | string)[],
): Promise<Map<string, UserSummary>> {
  const objectIds = uniqueObjectIds(
    ids.map((id) => (typeof id === 'string' ? toObjectId(id) : id)),
  );
  const summaries = await findUserSummariesByIds(objectIds);
  return new Map(summaries.map((summary) => [summary.id, summary]));
}

export async function getUserSummaryById(id: Types.ObjectId | string): Promise<UserSummary | null> {
  const objectId = typeof id === 'string' ? toObjectId(id) : id;
  const summaries = await getUserSummariesByIds([objectId]);
  return summaries.get(objectId.toHexString()) ?? null;
}

/** Cross-module read helper: find user ids matching an applicant name/email search. */
export async function findUserIdsBySearch(q: string): Promise<Types.ObjectId[]> {
  return findUserIdsByIdentifierQuery(q);
}

/** Cross-module transaction helper: approve a seller application's user side. */
export async function approveSellerApplicant(
  userId: Types.ObjectId,
  session: ClientSession,
): Promise<void> {
  const updated = await approveSellerApplicantRecord(userId, session);
  if (updated === null) {
    throw new AppError(409, 'INVALID_STATE', 'Applicant account is not eligible for approval');
  }
}

/** Cross-module update helper: approve a pending direct-registration seller account. */
export async function approvePendingSellerAccount(
  id: Types.ObjectId,
): Promise<UserRecord | null> {
  return approvePendingSellerAccountRecord(id);
}

/** Cross-module read helper for admin seller listing. */
export async function listSellerAccountRecords(
  query: ListSellerAccountsQuery,
): Promise<SellerAccountListResult> {
  return findSellerAccountRecords(query);
}

/** Cross-module read helper for admin seller detail. */
export async function getSellerAccountRecordById(id: Types.ObjectId): Promise<UserRecord | null> {
  return findSellerAccountRecordById(id);
}

/** Cross-module update helper for admin seller ban/unban. */
export async function setSellerAccountBan(
  id: Types.ObjectId,
  input: BanUserInput,
): Promise<UserRecord | null> {
  const existing = await findSellerAccountRecordById(id);
  if (existing === null) {
    return null;
  }
  return updateUserBanRecord(id, 'seller', buildBanUpdate(existing, input));
}
