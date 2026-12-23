import type { Listing as ListingRecord } from '../listings/listing.model.js';
import type { Order as OrderRecord } from '../orders/order.model.js';
import type { PaginationMeta, UserRecord, UserSummary } from '../users/user.types.js';
import type {
  AdminOrderSummaryDto,
  AdminSellerSummaryDto,
  SellerApplicationDto,
  SellerApplicationRecord,
  SellerListingDto,
} from './seller.types.js';

function toNullableString<T extends string>(value: T | null | undefined): T | null {
  return value ?? null;
}

function shortDescription(description: string): string {
  const limit = 160;
  if (description.length <= limit) {
    return description;
  }
  return `${description.slice(0, limit - 1)}…`;
}

export function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function serializeSellerApplication(
  record: SellerApplicationRecord,
  applicant: UserSummary | undefined,
): SellerApplicationDto {
  const applicantSummary: UserSummary = applicant ?? {
    id: record.userId.toHexString(),
    name: 'Unknown user',
    email: '',
    profileImage: null,
  };

  return {
    id: record._id.toHexString(),
    userId: record.userId.toHexString(),
    applicant: applicantSummary,
    businessName: record.businessName,
    businessDescription: record.businessDescription,
    hasDocument: typeof record.nidOrDocument === 'string' && record.nidOrDocument.length > 0,
    status: record.status,
    reviewedBy: record.reviewedBy ? record.reviewedBy.toHexString() : null,
    reviewedAt: record.reviewedAt ? record.reviewedAt.toISOString() : null,
    rejectionReason: record.rejectionReason ?? null,
    createdAt: record.createdAt.toISOString(),
  };
}

export function serializeAdminSellerSummary(
  record: UserRecord,
  listingsCount: number,
  totalSales: number,
): AdminSellerSummaryDto {
  return {
    id: record._id.toHexString(),
    name: record.name,
    email: record.email,
    profileImage: toNullableString(record.profileImage),
    businessName: toNullableString(record.businessName),
    phone: toNullableString(record.phone),
    sellerStatus: toNullableString(record.sellerStatus ?? null),
    isBanned: record.isBanned,
    listingsCount,
    totalSales,
    createdAt: record.createdAt.toISOString(),
  };
}

export function serializeSellerListing(listing: ListingRecord): SellerListingDto {
  return {
    id: listing._id.toHexString(),
    title: listing.title,
    description: listing.description,
    shortDescription: shortDescription(listing.description),
    images: [...listing.images],
    coverImage: listing.images[0] ?? null,
    price: listing.price,
    currency: 'BDT',
    condition: listing.condition,
    location: listing.location,
    categoryId: listing.categoryId.toHexString(),
    status: listing.status,
    isFeatured: listing.isFeatured,
    views: listing.views,
    rejectionReason: listing.moderation?.rejectionReason ?? null,
    createdAt: listing.createdAt.toISOString(),
    updatedAt: listing.updatedAt.toISOString(),
  };
}

export interface AdminOrderSummaryContext {
  buyer: UserSummary;
  seller: { businessName: string | null; profileImage: string | null };
  listing?: { title: string; images: string[] } | undefined;
}

export function serializeAdminOrderSummary(
  order: OrderRecord,
  context: AdminOrderSummaryContext,
): AdminOrderSummaryDto {
  const snapshot = order.listingSnapshot;
  const image = snapshot?.image ?? context.listing?.images[0] ?? null;

  return {
    id: order._id.toHexString(),
    buyer: context.buyer,
    seller: {
      id: order.sellerId.toHexString(),
      businessName: context.seller.businessName,
      profileImage: context.seller.profileImage,
    },
    listing: {
      id: order.listingId.toHexString(),
      title: snapshot?.title ?? context.listing?.title ?? 'Unavailable listing',
      image,
    },
    amount: order.amount,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}
