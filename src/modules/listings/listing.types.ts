import type { Types } from 'mongoose';
import type { ListingCondition, ListingStatus } from '../../shared/domain-enums.js';
import type { PaginationMeta } from '../users/user.types.js';

export interface ListingModerationRecord {
  reviewedBy?: Types.ObjectId | null;
  reviewedAt?: Date | null;
  rejectionReason?: string | null;
}

/** Lean `listings` document as stored in MongoDB. */
export interface ListingRecord {
  _id: Types.ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: Types.ObjectId;
  condition: ListingCondition;
  location: string;
  sellerId: Types.ObjectId;
  status: ListingStatus;
  isFeatured: boolean;
  views: number;
  createdAt: Date;
  updatedAt: Date;
  moderation?: ListingModerationRecord;
  deletedAt?: Date;
  deletedBy?: Types.ObjectId;
  soldAt?: Date;
  reservedOrderId?: Types.ObjectId;
  reservationExpiresAt?: Date;
}

export interface ListingCategorySummary {
  id: string;
  name: string;
}

export interface SellerRatingSummary {
  average: number;
  count: number;
}

export interface ListingCardSellerSummary {
  id: string;
  name: string;
  sellerRating: SellerRatingSummary;
}

export interface ListingDetailSellerSummary extends ListingCardSellerSummary {
  businessName: string | null;
  profileImage: string | null;
  location: string | null;
}

export interface ListingCardDto {
  id: string;
  title: string;
  shortDescription: string;
  price: number;
  currency: string;
  coverImage: string | null;
  condition: ListingCondition;
  category: ListingCategorySummary;
  location: string;
  seller: ListingCardSellerSummary;
  isFeatured: boolean;
  views: number;
  createdAt: string;
}

export interface SellerListingDto extends ListingCardDto {
  description: string;
  images: string[];
  categoryId: string;
  status: ListingStatus;
  rejectionReason: string | null;
  updatedAt: string;
}

export interface ListingModerationDto {
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
}

export interface AdminListingSellerSummary extends ListingCardSellerSummary {
  email: string;
  businessName: string | null;
  profileImage: string | null;
}

export interface AdminListingDto extends SellerListingDto {
  sellerId: string;
  seller: AdminListingSellerSummary;
  moderation: ListingModerationDto;
  deletedAt: string | null;
  deletedBy: string | null;
}

export interface ListingDetailDto extends Omit<ListingCardDto, 'seller'> {
  description: string;
  images: string[];
  categoryId: string;
  seller: ListingDetailSellerSummary;
  updatedAt: string;
  status?: ListingStatus;
  rejectionReason?: string | null;
  isInWishlist: boolean;
  canBuy: boolean;
}

export interface ListingCategoryRecord {
  _id: Types.ObjectId;
  name: string;
}

export interface ListingSellerRecord {
  _id: Types.ObjectId;
  name: string;
  email: string;
  businessName?: string | null;
  profileImage?: string | null;
  address?: string | null;
  isBanned?: boolean;
}

export interface ListingContext {
  categories: Map<string, ListingCategoryRecord>;
  sellers: Map<string, ListingSellerRecord>;
  ratings: Map<string, SellerRatingSummary>;
}

export interface ListingListResult<T> {
  data: T[];
  meta: PaginationMeta;
}

export interface ListingUpdate {
  $set?: Record<string, unknown>;
  $unset?: Record<string, 1>;
}
