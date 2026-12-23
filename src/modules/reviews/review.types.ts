import type { Types } from 'mongoose';
import type {
  OrderPaymentStatus,
  OrderStatus,
} from '../../shared/domain-enums.js';
import type { PaginationMeta } from '../users/user.types.js';

/** Lean `reviews` document as stored in MongoDB. */
export interface ReviewRecord {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  reviewerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  rating: number;
  comment?: string;
  createdAt: Date;
  isRemoved?: boolean;
  removedBy?: Types.ObjectId;
  removedAt?: Date;
}

export interface ReviewOrderEligibilityRecord {
  _id: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  amount: number;
  currency: string;
  createdAt: Date;
  deliveredAt?: Date;
  listingSnapshot?: {
    title: string;
    image: string;
  };
}

export interface ReviewUserRecord {
  _id: Types.ObjectId;
  name: string;
  email?: string;
  businessName?: string | null;
  profileImage?: string | null;
}

export interface ReviewListingRecord {
  _id: Types.ObjectId;
  title: string;
  images: string[];
}

export interface ReviewOrderRecord {
  _id: Types.ObjectId;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  amount: number;
  currency: string;
  createdAt: Date;
  deliveredAt?: Date;
  listingSnapshot?: {
    title: string;
    image: string;
  };
}

export interface ReviewContext {
  users: Map<string, ReviewUserRecord>;
  listings: Map<string, ReviewListingRecord>;
  orders: Map<string, ReviewOrderRecord>;
}

export interface ReviewReviewerSummaryDto {
  id: string;
  name: string;
  profileImage: string | null;
}

export interface AdminReviewReviewerSummaryDto extends ReviewReviewerSummaryDto {
  email: string | null;
}

export interface ReviewSellerSummaryDto {
  id: string;
  businessName: string | null;
}

export interface ReviewListingSummaryDto {
  id: string;
  title: string;
  image: string | null;
}

export interface ReviewOrderSummaryDto {
  id: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  amount: number;
  currency: string;
  createdAt: string;
  deliveredAt: string | null;
}

export interface ReviewDto {
  id: string;
  orderId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  reviewer: ReviewReviewerSummaryDto;
  seller: ReviewSellerSummaryDto;
  listing: ReviewListingSummaryDto;
}

export interface MyReviewDto extends ReviewDto {
  order: ReviewOrderSummaryDto | null;
}

export interface AdminReviewDto extends Omit<ReviewDto, 'reviewer'> {
  reviewer: AdminReviewReviewerSummaryDto;
  order: ReviewOrderSummaryDto | null;
  isRemoved: boolean;
  removedBy: string | null;
  removedAt: string | null;
}

export interface ReviewRatingSummaryDto {
  average: number;
  count: number;
}

export interface ReviewPaginationMeta extends PaginationMeta {
  summary: ReviewRatingSummaryDto;
}

export interface ReviewListResult<
  T,
  M extends PaginationMeta = PaginationMeta,
> {
  data: T[];
  meta: M;
}
