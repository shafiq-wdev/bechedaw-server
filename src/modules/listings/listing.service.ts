import { Types } from 'mongoose';
import { isOwner, type AuthContext } from '../../middleware/authorize.js';
import { AppError } from '../../shared/errors.js';
import {
  createListingRecord,
  findActiveListingCategoryById,
  findAdminListingRecords,
  findFeaturedListingRecords,
  findListingRecordById,
  findListingSellerEligibilityById,
  findOwnedListingRecordById,
  findPublicListingRecords,
  findSellerListingRecords,
  hardDeleteOwnedListingRecord,
  hasAnyOrderForListing,
  hasBlockingOrderForListing,
  incrementListingViews,
  isListingInUserWishlist,
  isPublicListingStatus,
  loadListingContext,
  softDeleteListingRecord,
  updateListingRecord,
  updatePendingListingRecord,
} from './listing.repository.js';
import {
  buildPaginationMeta,
  serializeAdminListing,
  serializeListingCard,
  serializeListingDetail,
  serializeSellerListing,
} from './listing.serializer.js';
import type {
  AdminListingDto,
  ListingCardDto,
  ListingDetailDto,
  ListingListResult,
  ListingRecord,
  ListingUpdate,
  SellerListingDto,
} from './listing.types.js';
import type {
  CreateListingInput,
  DeleteListingBodyInput,
  FeatureListingBodyInput,
  ListAdminListingsQueryInput,
  ListFeaturedListingsQueryInput,
  ListPublicListingsQueryInput,
  ListSellerListingsQueryInput,
  RejectListingBodyInput,
  UpdateListingInput,
} from './listing.validation.js';

function toObjectId(value: string): Types.ObjectId {
  return new Types.ObjectId(value);
}

function listingNotFoundError(): AppError {
  return new AppError(404, 'LISTING_NOT_FOUND', 'Listing not found');
}

function invalidStateError(message: string): AppError {
  return new AppError(409, 'INVALID_STATE', message);
}

function categoryValidationError(): AppError {
  return new AppError(422, 'VALIDATION_ERROR', 'Category must reference an active category', [
    { field: 'categoryId', message: 'Category does not exist or is inactive' },
  ]);
}

function assertApprovedSeller(auth: AuthContext): void {
  if (auth.isBanned) {
    throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
  }
  if (auth.role !== 'seller' || auth.sellerStatus !== 'approved') {
    throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
  }
}

function areStringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function hasSignificantChanges(record: ListingRecord, input: UpdateListingInput): boolean {
  if (input.title !== undefined && input.title !== record.title) {
    return true;
  }
  if (input.price !== undefined && input.price !== record.price) {
    return true;
  }
  if (input.images !== undefined && !areStringArraysEqual(input.images, record.images)) {
    return true;
  }
  if (
    input.categoryId !== undefined &&
    !new Types.ObjectId(input.categoryId).equals(record.categoryId)
  ) {
    return true;
  }
  if (input.condition !== undefined && input.condition !== record.condition) {
    return true;
  }
  return false;
}

async function ensureActiveCategory(categoryId: string): Promise<Types.ObjectId> {
  const id = toObjectId(categoryId);
  const category = await findActiveListingCategoryById(id);
  if (category === null) {
    throw categoryValidationError();
  }
  return id;
}

export async function listPublicListings(
  query: ListPublicListingsQueryInput,
): Promise<ListingListResult<ListingCardDto>> {
  const { records, total } = await findPublicListingRecords(query);
  const context = await loadListingContext(records);
  return {
    data: records.map((record) => serializeListingCard(record, context)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function listFeaturedListings(
  query: ListFeaturedListingsQueryInput,
): Promise<ListingCardDto[]> {
  const records = await findFeaturedListingRecords(query.limit);
  const context = await loadListingContext(records);
  return records.map((record) => serializeListingCard(record, context));
}

export async function getListingDetail(
  listingId: string,
  auth: AuthContext | null,
): Promise<ListingDetailDto> {
  const id = toObjectId(listingId);
  const record = await findListingRecordById(id);
  if (record === null || record.deletedAt != null) {
    throw listingNotFoundError();
  }

  const context = await loadListingContext([record]);
  const seller = context.sellers.get(record.sellerId.toHexString());
  const sellerBanned = seller?.isBanned === true;
  const isPublic = isPublicListingStatus(record.status) && !sellerBanned;
  const isAdmin = auth !== null && auth.role === 'admin';
  const owner = auth !== null && isOwner(auth, record.sellerId);

  if (!isPublic && !isAdmin && !owner) {
    throw listingNotFoundError();
  }

  const shouldIncrementViews = isPublic && !isAdmin && !owner;
  if (shouldIncrementViews) {
    const updatedViews = await incrementListingViews(id);
    if (updatedViews !== null) {
      record.views = updatedViews;
    }
  }

  let isInWishlist = false;
  if (auth !== null) {
    isInWishlist = await isListingInUserWishlist(toObjectId(auth.userId), id);
  }

  const canBuy =
    isPublic &&
    auth !== null &&
    !auth.isBanned &&
    !isAdmin &&
    !owner &&
    !sellerBanned &&
    (auth.role === 'user' || (auth.role === 'seller' && auth.sellerStatus === 'approved'));

  return serializeListingDetail(record, context, {
    includePrivateStatus: isAdmin || owner,
    isInWishlist,
    canBuy,
  });
}

export async function listSellerListings(
  auth: AuthContext,
  query: ListSellerListingsQueryInput,
): Promise<ListingListResult<SellerListingDto>> {
  assertApprovedSeller(auth);
  const sellerId = toObjectId(auth.userId);
  const { records, total } = await findSellerListingRecords(sellerId, query);
  const context = await loadListingContext(records);
  return {
    data: records.map((record) => serializeSellerListing(record, context)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function createListing(
  auth: AuthContext,
  input: CreateListingInput,
): Promise<SellerListingDto> {
  assertApprovedSeller(auth);
  const categoryId = await ensureActiveCategory(input.categoryId);
  const sellerId = toObjectId(auth.userId);
  const record = await createListingRecord({
    title: input.title,
    description: input.description,
    images: [...input.images],
    price: input.price,
    categoryId,
    condition: input.condition,
    location: input.location,
    sellerId,
  });
  const context = await loadListingContext([record]);
  return serializeSellerListing(record, context);
}

export async function getSellerListing(
  auth: AuthContext,
  listingId: string,
): Promise<SellerListingDto> {
  assertApprovedSeller(auth);
  const sellerId = toObjectId(auth.userId);
  const record = await findOwnedListingRecordById(toObjectId(listingId), sellerId);
  if (record === null) {
    throw listingNotFoundError();
  }
  const context = await loadListingContext([record]);
  return serializeSellerListing(record, context);
}

export async function updateSellerListing(
  auth: AuthContext,
  listingId: string,
  input: UpdateListingInput,
): Promise<SellerListingDto> {
  assertApprovedSeller(auth);
  const id = toObjectId(listingId);
  const sellerId = toObjectId(auth.userId);
  const record = await findOwnedListingRecordById(id, sellerId);
  if (record === null) {
    throw listingNotFoundError();
  }
  if (record.status === 'sold') {
    throw invalidStateError('Sold listings cannot be edited');
  }

  const significantChange = hasSignificantChanges(record, input);
  if (significantChange && (await hasBlockingOrderForListing(id))) {
    throw new AppError(
      409,
      'LISTING_HAS_ACTIVE_ORDER',
      'Listing has a confirmed or fulfilled order and cannot be changed in this way',
    );
  }

  let nextCategoryId: Types.ObjectId | undefined;
  if (input.categoryId !== undefined) {
    nextCategoryId = await ensureActiveCategory(input.categoryId);
  }

  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};

  if (input.title !== undefined) {
    set.title = input.title;
  }
  if (input.description !== undefined) {
    set.description = input.description;
  }
  if (input.images !== undefined) {
    set.images = [...input.images];
  }
  if (input.price !== undefined) {
    set.price = input.price;
  }
  if (nextCategoryId !== undefined) {
    set.categoryId = nextCategoryId;
  }
  if (input.condition !== undefined) {
    set.condition = input.condition;
  }
  if (input.location !== undefined) {
    set.location = input.location;
  }

  if (record.status === 'rejected') {
    set.status = 'pending';
    set.isFeatured = false;
    unset.moderation = 1;
  } else if (isPublicListingStatus(record.status) && significantChange) {
    set.status = 'pending';
    set.isFeatured = false;
    unset.moderation = 1;
  }

  const update: ListingUpdate = { $set: set };
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }

  const updated = await updateListingRecord(id, update);
  if (updated === null) {
    throw listingNotFoundError();
  }
  const context = await loadListingContext([updated]);
  return serializeSellerListing(updated, context);
}

export async function deleteSellerListing(auth: AuthContext, listingId: string): Promise<void> {
  assertApprovedSeller(auth);
  const id = toObjectId(listingId);
  const sellerId = toObjectId(auth.userId);
  const record = await findOwnedListingRecordById(id, sellerId);
  if (record === null) {
    throw listingNotFoundError();
  }

  if (await hasAnyOrderForListing(id)) {
    const deleted = await softDeleteListingRecord(id, sellerId);
    if (deleted === null) {
      throw listingNotFoundError();
    }
    return;
  }

  const deleted = await hardDeleteOwnedListingRecord(id, sellerId);
  if (!deleted) {
    throw listingNotFoundError();
  }
}

export async function listAdminListings(
  query: ListAdminListingsQueryInput,
): Promise<ListingListResult<AdminListingDto>> {
  const { records, total } = await findAdminListingRecords(query);
  const context = await loadListingContext(records);
  return {
    data: records.map((record) => serializeAdminListing(record, context)),
    meta: buildPaginationMeta(query.page, query.limit, total),
  };
}

export async function getAdminListing(listingId: string): Promise<AdminListingDto> {
  const record = await findListingRecordById(toObjectId(listingId));
  if (record === null) {
    throw listingNotFoundError();
  }
  const context = await loadListingContext([record]);
  return serializeAdminListing(record, context);
}

export async function approveAdminListing(
  listingId: string,
  adminId: string,
): Promise<AdminListingDto> {
  const id = toObjectId(listingId);
  const record = await findListingRecordById(id);
  if (record === null || record.deletedAt != null) {
    throw listingNotFoundError();
  }
  if (record.status !== 'pending') {
    throw invalidStateError('Only pending listings can be approved');
  }

  const reviewerId = toObjectId(adminId);
  const [category, seller] = await Promise.all([
    findActiveListingCategoryById(record.categoryId),
    findListingSellerEligibilityById(record.sellerId),
  ]);
  if (
    category === null ||
    seller === null ||
    seller.role !== 'seller' ||
    seller.sellerStatus !== 'approved' ||
    seller.isBanned
  ) {
    throw invalidStateError(
      'Listing cannot be approved because its category or seller is no longer eligible',
    );
  }

  const updated = await updatePendingListingRecord(id, {
    $set: {
      status: 'approved',
      'moderation.reviewedBy': reviewerId,
      'moderation.reviewedAt': new Date(),
    },
    $unset: { 'moderation.rejectionReason': 1 },
  });
  if (updated === null) {
    throw invalidStateError('Only pending listings can be approved');
  }
  const context = await loadListingContext([updated]);
  return serializeAdminListing(updated, context);
}

export async function rejectAdminListing(
  listingId: string,
  adminId: string,
  input: RejectListingBodyInput,
): Promise<AdminListingDto> {
  const id = toObjectId(listingId);
  const record = await findListingRecordById(id);
  if (record === null || record.deletedAt != null) {
    throw listingNotFoundError();
  }
  if (record.status !== 'pending') {
    throw invalidStateError('Only pending listings can be rejected');
  }

  const set: Record<string, unknown> = {
    status: 'rejected',
    isFeatured: false,
    'moderation.reviewedBy': toObjectId(adminId),
    'moderation.reviewedAt': new Date(),
  };
  const unset: Record<string, 1> = {};
  if (input.reason !== undefined) {
    set['moderation.rejectionReason'] = input.reason;
  } else {
    unset['moderation.rejectionReason'] = 1;
  }
  const update: ListingUpdate = { $set: set };
  if (Object.keys(unset).length > 0) {
    update.$unset = unset;
  }

  const updated = await updatePendingListingRecord(id, update);
  if (updated === null) {
    throw invalidStateError('Only pending listings can be rejected');
  }
  const context = await loadListingContext([updated]);
  return serializeAdminListing(updated, context);
}

export async function featureAdminListing(
  listingId: string,
  input: FeatureListingBodyInput,
): Promise<AdminListingDto> {
  const id = toObjectId(listingId);
  const record = await findListingRecordById(id);
  if (record === null || record.deletedAt != null) {
    throw listingNotFoundError();
  }

  if (input.isFeatured) {
    const statusIsPublic = isPublicListingStatus(record.status);
    const seller = statusIsPublic ? await findListingSellerEligibilityById(record.sellerId) : null;
    if (!statusIsPublic || seller?.isBanned === true) {
      throw invalidStateError('Only public listings can be featured');
    }
  }

  const updated = await updateListingRecord(id, { $set: { isFeatured: input.isFeatured } });
  if (updated === null) {
    throw listingNotFoundError();
  }
  const context = await loadListingContext([updated]);
  return serializeAdminListing(updated, context);
}

export async function deleteAdminListing(
  listingId: string,
  adminId: string,
  input: DeleteListingBodyInput,
): Promise<void> {
  const id = toObjectId(listingId);
  const record = await findListingRecordById(id);
  if (record === null) {
    throw listingNotFoundError();
  }
  if (record.deletedAt != null) {
    return;
  }

  const extraSet: Record<string, unknown> = {
    'moderation.reviewedBy': toObjectId(adminId),
    'moderation.reviewedAt': new Date(),
  };
  if (input.reason !== undefined) {
    extraSet['moderation.rejectionReason'] = input.reason;
  }
  await softDeleteListingRecord(id, toObjectId(adminId), extraSet);
}
