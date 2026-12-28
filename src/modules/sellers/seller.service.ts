import mongoose, { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/authorize.js';
import { AppError } from '../../shared/errors.js';
import {
  approvePendingSellerAccount,
  approveSellerApplicant,
  findUserIdsBySearch,
  getSellerAccountRecordById,
  getUserSummariesByIds,
  getUserSummaryById,
  listSellerAccountRecords,
  setSellerAccountBan,
  type UserSummary,
} from '../users/user.index.js';
import {
  approveSellerApplicationRecord,
  countListingsBySeller,
  countListingsBySellerIds,
  countSalesBySeller,
  createSellerApplication,
  findApplicationById,
  findLatestApplicationByUserId,
  findListingCardsByIds,
  findListingsBySeller,
  findPendingApplicationByUserId,
  findSalesBySeller,
  findSellerApplicationRecords,
  getPaidSalesTotalsBySellerIds,
  rejectSellerApplicationRecord,
} from './seller.repository.js';
import {
  buildPaginationMeta,
  serializeAdminOrderSummary,
  serializeAdminSellerSummary,
  serializeSellerApplication,
  serializeSellerListing,
} from './seller.serializer.js';
import type {
  AdminSellerDetailDto,
  AdminSellerSummaryDto,
  SellerApplicationDto,
  SellerApplicationRecord,
} from './seller.types.js';
import type {
  AdminSellerDetailQueryInput,
  BanSellerBodyInput,
  ListAdminApplicationsQueryInput,
  ListAdminSellersQueryInput,
  RejectApplicationBodyInput,
  SubmitSellerApplicationInput,
} from './seller.validation.js';
import type { PaginationMeta } from '../users/user.types.js';

const ADMIN_SELLER_DETAIL_PAGE_SIZE = 20;

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function uniqueObjectIds(values: readonly Types.ObjectId[]): Types.ObjectId[] {
  const unique = new Map<string, Types.ObjectId>();
  for (const value of values) {
    unique.set(value.toHexString(), value);
  }
  return [...unique.values()];
}

async function serializeApplicationWithApplicant(
  record: SellerApplicationRecord,
): Promise<SellerApplicationDto> {
  const applicant = await getUserSummaryById(record.userId);
  return serializeSellerApplication(record, applicant ?? undefined);
}

export async function submitSellerApplication(
  auth: AuthContext,
  input: SubmitSellerApplicationInput,
): Promise<SellerApplicationDto> {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role !== 'user') {
    throw new AppError(403, 'FORBIDDEN', 'Only user accounts can apply to become a seller');
  }

  const userId = toObjectId(auth.userId);
  const pending = await findPendingApplicationByUserId(userId);
  if (pending !== null) {
    throw new AppError(409, 'APPLICATION_PENDING', 'A seller application is already pending');
  }

  let record: SellerApplicationRecord;
  try {
    record = await createSellerApplication({
      userId,
      businessName: input.businessName,
      businessDescription: input.businessDescription,
      nidOrDocument: input.nidOrDocument,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(409, 'APPLICATION_PENDING', 'A seller application is already pending');
    }
    throw error;
  }

  return serializeApplicationWithApplicant(record);
}

export async function getMySellerApplication(
  auth: AuthContext,
): Promise<SellerApplicationDto | null> {
  if (auth.role !== 'user' && auth.role !== 'seller') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
  }
  const record = await findLatestApplicationByUserId(toObjectId(auth.userId));
  if (record === null) {
    return null;
  }
  return serializeApplicationWithApplicant(record);
}

export async function listAdminSellerApplications(
  query: ListAdminApplicationsQueryInput,
): Promise<{ data: SellerApplicationDto[]; meta: PaginationMeta }> {
  const matchingUserIds =
    query.q !== undefined && query.q.trim().length > 0 ? await findUserIdsBySearch(query.q) : [];
  const { records, total } = await findSellerApplicationRecords(query, matchingUserIds);
  const applicants = await getUserSummariesByIds(records.map((record) => record.userId));

  return {
    data: records.map((record) =>
      serializeSellerApplication(record, applicants.get(record.userId.toHexString())),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getAdminSellerApplication(id: string): Promise<SellerApplicationDto> {
  const record = await findApplicationById(toObjectId(id));
  if (record === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  return serializeApplicationWithApplicant(record);
}

export async function approveSellerApplication(
  applicationId: string,
  adminId: string,
): Promise<SellerApplicationDto> {
  const id = toObjectId(applicationId);
  const reviewerId = toObjectId(adminId);
  const session = await mongoose.startSession();
  const approvedApplications: SellerApplicationRecord[] = [];

  try {
    await session.withTransaction(async () => {
      const existing = await findApplicationById(id, session);
      if (existing === null) {
        throw new AppError(404, 'NOT_FOUND', 'Resource not found');
      }
      if (existing.status !== 'pending') {
        throw new AppError(
          409,
          'APPLICATION_ALREADY_REVIEWED',
          'Seller application has already been reviewed',
        );
      }

      const updated = await approveSellerApplicationRecord(id, reviewerId, session);
      if (updated === null) {
        throw new AppError(
          409,
          'APPLICATION_ALREADY_REVIEWED',
          'Seller application has already been reviewed',
        );
      }

      await approveSellerApplicant(existing.userId, session);
      approvedApplications.push(updated);
    });
  } finally {
    await session.endSession();
  }

  const approved = approvedApplications[0];
  if (approved === undefined) {
    throw new AppError(
      409,
      'APPLICATION_ALREADY_REVIEWED',
      'Seller application has already been reviewed',
    );
  }
  return serializeApplicationWithApplicant(approved);
}

export async function rejectSellerApplication(
  applicationId: string,
  adminId: string,
  input: RejectApplicationBodyInput,
): Promise<SellerApplicationDto> {
  const id = toObjectId(applicationId);
  const reviewerId = toObjectId(adminId);
  const existing = await findApplicationById(id);
  if (existing === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  if (existing.status !== 'pending') {
    throw new AppError(
      409,
      'APPLICATION_ALREADY_REVIEWED',
      'Seller application has already been reviewed',
    );
  }

  const updated = await rejectSellerApplicationRecord(id, reviewerId, input.reason);
  if (updated === null) {
    throw new AppError(
      409,
      'APPLICATION_ALREADY_REVIEWED',
      'Seller application has already been reviewed',
    );
  }
  return serializeApplicationWithApplicant(updated);
}

export async function listAdminSellers(
  query: ListAdminSellersQueryInput,
): Promise<{ data: AdminSellerSummaryDto[]; meta: PaginationMeta }> {
  const { records, total } = await listSellerAccountRecords(query);
  const sellerIds = records.map((record) => record._id);
  const [listingCounts, salesTotals] = await Promise.all([
    countListingsBySellerIds(sellerIds),
    getPaidSalesTotalsBySellerIds(sellerIds),
  ]);

  return {
    data: records.map((record) =>
      serializeAdminSellerSummary(
        record,
        listingCounts.get(record._id.toHexString()) ?? 0,
        salesTotals.get(record._id.toHexString()) ?? 0,
      ),
    ),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getAdminSellerDetail(
  sellerId: string,
  query: AdminSellerDetailQueryInput,
): Promise<AdminSellerDetailDto> {
  const id = toObjectId(sellerId);
  const record = await getSellerAccountRecordById(id);
  if (record === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const listingsSkip = (query.listingsPage - 1) * ADMIN_SELLER_DETAIL_PAGE_SIZE;
  const salesSkip = (query.salesPage - 1) * ADMIN_SELLER_DETAIL_PAGE_SIZE;

  const [listingsTotal, listings, salesTotal, sales, salesTotals] = await Promise.all([
    countListingsBySeller(id),
    findListingsBySeller(id, listingsSkip, ADMIN_SELLER_DETAIL_PAGE_SIZE),
    countSalesBySeller(id),
    findSalesBySeller(id, salesSkip, ADMIN_SELLER_DETAIL_PAGE_SIZE),
    getPaidSalesTotalsBySellerIds([id]),
  ]);

  const buyerIds = uniqueObjectIds(sales.map((order) => order.buyerId));
  const listingIds = uniqueObjectIds(sales.map((order) => order.listingId));
  const [buyers, listingCards] = await Promise.all([
    getUserSummariesByIds(buyerIds),
    findListingCardsByIds(listingIds),
  ]);
  const listingMap = new Map(listingCards.map((listing) => [listing._id.toHexString(), listing]));
  const sellerContext = {
    businessName: record.businessName ?? null,
    profileImage: record.profileImage ?? null,
  };

  const serializedSales = sales.map((order) => {
    const buyerKey = order.buyerId.toHexString();
    const buyer: UserSummary = buyers.get(buyerKey) ?? {
      id: buyerKey,
      name: 'Unknown user',
      email: '',
      profileImage: null,
    };
    return serializeAdminOrderSummary(order, {
      buyer,
      seller: sellerContext,
      listing: listingMap.get(order.listingId.toHexString()),
    });
  });

  const totalSales = salesTotals.get(id.toHexString()) ?? 0;
  const stats = {
    listingsCount: listingsTotal,
    totalSales,
    salesCount: salesTotal,
  };

  return {
    seller: serializeAdminSellerSummary(record, listingsTotal, totalSales),
    listings: listings.map(serializeSellerListing),
    listingsMeta: buildPaginationMeta(
      query.listingsPage,
      ADMIN_SELLER_DETAIL_PAGE_SIZE,
      listingsTotal,
    ),
    sales: serializedSales,
    salesMeta: buildPaginationMeta(query.salesPage, ADMIN_SELLER_DETAIL_PAGE_SIZE, salesTotal),
    stats,
  };
}

export async function approveAdminSeller(sellerId: string): Promise<AdminSellerSummaryDto> {
  const id = toObjectId(sellerId);
  const existing = await getSellerAccountRecordById(id);
  if (existing === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }
  if (existing.sellerStatus === 'approved') {
    throw new AppError(409, 'SELLER_ALREADY_APPROVED', 'Seller account is already approved');
  }
  if (existing.sellerStatus !== 'pending') {
    throw new AppError(409, 'INVALID_STATE', 'Only pending seller accounts can be approved');
  }

  const updated = await approvePendingSellerAccount(id);
  if (updated === null) {
    const current = await getSellerAccountRecordById(id);
    if (current === null) {
      throw new AppError(404, 'NOT_FOUND', 'Resource not found');
    }
    if (current.sellerStatus === 'approved') {
      throw new AppError(409, 'SELLER_ALREADY_APPROVED', 'Seller account is already approved');
    }
    throw new AppError(409, 'INVALID_STATE', 'Only pending seller accounts can be approved');
  }

  const [listingCounts, salesTotals] = await Promise.all([
    countListingsBySellerIds([id]),
    getPaidSalesTotalsBySellerIds([id]),
  ]);
  return serializeAdminSellerSummary(
    updated,
    listingCounts.get(id.toHexString()) ?? 0,
    salesTotals.get(id.toHexString()) ?? 0,
  );
}

export async function banAdminSeller(
  sellerId: string,
  input: BanSellerBodyInput,
): Promise<AdminSellerSummaryDto> {
  const id = toObjectId(sellerId);
  const existing = await getSellerAccountRecordById(id);
  if (existing === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const updated = await setSellerAccountBan(id, input);
  if (updated === null) {
    throw new AppError(404, 'NOT_FOUND', 'Resource not found');
  }

  const [listingCounts, salesTotals] = await Promise.all([
    countListingsBySellerIds([id]),
    getPaidSalesTotalsBySellerIds([id]),
  ]);
  return serializeAdminSellerSummary(
    updated,
    listingCounts.get(id.toHexString()) ?? 0,
    salesTotals.get(id.toHexString()) ?? 0,
  );
}
