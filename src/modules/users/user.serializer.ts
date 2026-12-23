import type { Order as OrderRecord } from '../orders/order.model.js';
import type {
  AdminUserDetailDto,
  AdminUserSummaryDto,
  OrderSummaryDto,
  PaginationMeta,
  SellerRatingSummary,
  UserProfileDto,
  UserRecord,
  UserSummary,
} from './user.types.js';

export interface OrderSummaryContext {
  seller?: { name: string; businessName?: string | null; profileImage?: string | null } | undefined;
  listing?: { title: string; images: string[] } | undefined;
  hasReview: boolean;
}

function toIso(value: Date): string {
  return value.toISOString();
}

function toNullableString<T extends string>(value: T | null | undefined): T | null {
  return value ?? null;
}

export function serializeUserProfile(
  record: UserRecord,
  sellerRating: SellerRatingSummary,
): UserProfileDto {
  return {
    id: record._id.toHexString(),
    name: record.name,
    email: record.email,
    profileImage: toNullableString(record.profileImage),
    phone: toNullableString(record.phone),
    address: toNullableString(record.address),
    role: record.role,
    sellerStatus: toNullableString(record.sellerStatus ?? null),
    businessName: toNullableString(record.businessName),
    businessDescription: toNullableString(record.businessDescription),
    isBanned: record.isBanned,
    wishlistCount: record.wishlist?.length ?? 0,
    sellerRating,
    createdAt: toIso(record.createdAt),
  };
}

export function serializeUserSummary(record: {
  _id: { toHexString(): string };
  name: string;
  email: string;
  profileImage?: string | null;
}): UserSummary {
  return {
    id: record._id.toHexString(),
    name: record.name,
    email: record.email,
    profileImage: toNullableString(record.profileImage),
  };
}

export function serializeAdminUserSummary(
  record: UserRecord,
  ordersCount: number,
): AdminUserSummaryDto {
  return {
    id: record._id.toHexString(),
    name: record.name,
    email: record.email,
    profileImage: toNullableString(record.profileImage),
    phone: toNullableString(record.phone),
    isBanned: record.isBanned,
    createdAt: toIso(record.createdAt),
    ordersCount,
  };
}

export function serializeAdminUserDetail(
  record: UserRecord,
  ordersCount: number,
): AdminUserDetailDto {
  return {
    ...serializeAdminUserSummary(record, ordersCount),
    address: toNullableString(record.address),
    role: record.role,
    sellerStatus: toNullableString(record.sellerStatus ?? null),
    businessName: toNullableString(record.businessName),
    businessDescription: toNullableString(record.businessDescription),
    wishlistCount: record.wishlist?.length ?? 0,
    bannedAt: record.bannedAt ? toIso(record.bannedAt) : null,
    banReason: toNullableString(record.banReason),
    updatedAt: toIso(record.updatedAt),
  };
}

export function serializeOrderSummary(
  order: OrderRecord,
  context: OrderSummaryContext,
): OrderSummaryDto {
  const snapshot = order.listingSnapshot;
  const listingImage = snapshot?.image ?? context.listing?.images[0] ?? null;

  return {
    id: order._id.toHexString(),
    listing: {
      id: order.listingId.toHexString(),
      title: snapshot?.title ?? context.listing?.title ?? 'Unavailable listing',
      image: listingImage,
    },
    seller: {
      id: order.sellerId.toHexString(),
      businessName: context.seller?.businessName ?? context.seller?.name ?? null,
      profileImage: toNullableString(context.seller?.profileImage),
    },
    amount: order.amount,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    canDeliver: order.status === 'shipped',
    canReview: order.status === 'delivered' && !context.hasReview,
    hasReview: context.hasReview,
    createdAt: toIso(order.createdAt),
    updatedAt: toIso(order.updatedAt),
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
