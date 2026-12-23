import type { PaginationMeta } from '../users/user.types.js';
import type {
  AdminListingDto,
  ListingCardDto,
  ListingCardSellerSummary,
  ListingCategorySummary,
  ListingContext,
  ListingDetailDto,
  ListingDetailSellerSummary,
  ListingRecord,
  SellerListingDto,
  SellerRatingSummary,
} from './listing.types.js';

const DEFAULT_RATING: SellerRatingSummary = { average: 0, count: 0 };
const SHORT_DESCRIPTION_LIMIT = 160;

function shortDescription(description: string): string {
  if (description.length <= SHORT_DESCRIPTION_LIMIT) {
    return description;
  }
  return `${description.slice(0, SHORT_DESCRIPTION_LIMIT - 1)}…`;
}

function toNullableString(value: string | null | undefined): string | null {
  return value ?? null;
}

function getCategorySummary(
  record: ListingRecord,
  context: ListingContext,
): ListingCategorySummary {
  const categoryId = record.categoryId.toHexString();
  const category = context.categories.get(categoryId);
  return {
    id: categoryId,
    name: category?.name ?? 'Unknown category',
  };
}

function getSellerSummary(
  record: ListingRecord,
  context: ListingContext,
): ListingCardSellerSummary {
  const sellerId = record.sellerId.toHexString();
  const seller = context.sellers.get(sellerId);
  return {
    id: sellerId,
    name: seller?.name ?? 'Unknown seller',
    sellerRating: context.ratings.get(sellerId) ?? DEFAULT_RATING,
  };
}

function serializeBaseCard(record: ListingRecord, context: ListingContext): ListingCardDto {
  return {
    id: record._id.toHexString(),
    title: record.title,
    shortDescription: shortDescription(record.description),
    price: record.price,
    currency: 'BDT',
    coverImage: record.images[0] ?? null,
    condition: record.condition,
    category: getCategorySummary(record, context),
    location: record.location,
    seller: getSellerSummary(record, context),
    isFeatured: record.isFeatured,
    views: record.views,
    createdAt: record.createdAt.toISOString(),
  };
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function serializeListingCard(
  record: ListingRecord,
  context: ListingContext,
): ListingCardDto {
  return serializeBaseCard(record, context);
}

export function serializeSellerListing(
  record: ListingRecord,
  context: ListingContext,
): SellerListingDto {
  return {
    ...serializeBaseCard(record, context),
    description: record.description,
    images: [...record.images],
    categoryId: record.categoryId.toHexString(),
    status: record.status,
    rejectionReason: record.moderation?.rejectionReason ?? null,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export function serializeAdminListing(
  record: ListingRecord,
  context: ListingContext,
): AdminListingDto {
  const base = serializeBaseCard(record, context);
  const sellerId = record.sellerId.toHexString();
  const seller = context.sellers.get(sellerId);
  return {
    ...base,
    description: record.description,
    images: [...record.images],
    categoryId: record.categoryId.toHexString(),
    status: record.status,
    rejectionReason: record.moderation?.rejectionReason ?? null,
    updatedAt: record.updatedAt.toISOString(),
    sellerId,
    seller: {
      ...base.seller,
      email: seller?.email ?? '',
      businessName: toNullableString(seller?.businessName),
      profileImage: toNullableString(seller?.profileImage),
    },
    moderation: {
      reviewedBy: record.moderation?.reviewedBy ? record.moderation.reviewedBy.toHexString() : null,
      reviewedAt: record.moderation?.reviewedAt ? record.moderation.reviewedAt.toISOString() : null,
      rejectionReason: record.moderation?.rejectionReason ?? null,
    },
    deletedAt: record.deletedAt ? record.deletedAt.toISOString() : null,
    deletedBy: record.deletedBy ? record.deletedBy.toHexString() : null,
  };
}

export interface ListingDetailSerializeOptions {
  includePrivateStatus: boolean;
  isInWishlist: boolean;
  canBuy: boolean;
}

export function serializeListingDetail(
  record: ListingRecord,
  context: ListingContext,
  options: ListingDetailSerializeOptions,
): ListingDetailDto {
  const { seller: cardSeller, ...card } = serializeBaseCard(record, context);
  const sellerId = record.sellerId.toHexString();
  const seller = context.sellers.get(sellerId);
  const detailSeller: ListingDetailSellerSummary = {
    ...cardSeller,
    businessName: toNullableString(seller?.businessName),
    profileImage: toNullableString(seller?.profileImage),
    location: toNullableString(seller?.address),
  };

  return {
    ...card,
    description: record.description,
    images: [...record.images],
    categoryId: record.categoryId.toHexString(),
    seller: detailSeller,
    updatedAt: record.updatedAt.toISOString(),
    ...(options.includePrivateStatus
      ? {
          status: record.status,
          rejectionReason: record.moderation?.rejectionReason ?? null,
        }
      : {}),
    isInWishlist: options.isInWishlist,
    canBuy: options.canBuy,
  };
}
