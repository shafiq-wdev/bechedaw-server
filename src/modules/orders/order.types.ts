import type { Types } from 'mongoose';
import type {
  ListingCondition,
  ListingStatus,
  OrderPaymentStatus,
  OrderStatus,
  PaymentStatus,
  SellerStatus,
  UserRole,
} from '../../shared/domain-enums.js';
import type { PaginationMeta } from '../users/user.types.js';
import type { ListingSnapshot, ShippingAddress } from './order.model.js';

/** Lean `orders` document as stored in MongoDB. */
export interface OrderRecord {
  _id: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  amount: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  shippingAddress: ShippingAddress;
  createdAt: Date;
  updatedAt: Date;
  listingSnapshot?: ListingSnapshot;
  currency: string;
  confirmedAt?: Date;
  shippedAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  refundedAt?: Date;
  cancellationReason?: string;
  refundReason?: string;
}

export interface OrderUserRecord {
  _id: Types.ObjectId;
  name: string;
  email?: string;
  profileImage?: string | null;
  phone?: string | null;
  businessName?: string | null;
  role?: UserRole;
  sellerStatus?: SellerStatus | null;
  isBanned?: boolean;
}

export interface OrderListingRecord {
  _id: Types.ObjectId;
  title: string;
  images: string[];
  price: number;
  condition: ListingCondition;
  categoryId: Types.ObjectId;
  sellerId: Types.ObjectId;
  status: ListingStatus;
  deletedAt?: Date;
  soldAt?: Date;
  reservedOrderId?: Types.ObjectId;
  reservationExpiresAt?: Date;
}

export interface OrderReviewRecord {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  rating: number;
  comment?: string;
  createdAt: Date;
  isRemoved?: boolean;
}

export interface OrderPaymentRecord {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  transactionId: string;
  amount: number;
  method: string;
  status: PaymentStatus;
  currency?: string;
  paidAt?: Date;
  refundedAt?: Date;
  createdAt: Date;
  updatedAt?: Date;
}

export interface OrderContext {
  buyers: Map<string, OrderUserRecord>;
  sellers: Map<string, OrderUserRecord>;
  listings: Map<string, OrderListingRecord>;
  reviews: Map<string, OrderReviewRecord>;
}

export interface OrderListingSummaryDto {
  id: string;
  title: string;
  image: string | null;
}

export interface OrderSellerSummaryDto {
  id: string;
  businessName: string | null;
  profileImage: string | null;
}

export interface OrderBuyerSummaryDto {
  id: string;
  name: string;
  profileImage: string | null;
  phone: string | null;
}

export interface OrderSummaryDto {
  id: string;
  listing: OrderListingSummaryDto;
  seller: OrderSellerSummaryDto;
  amount: number;
  currency: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  canDeliver: boolean;
  canReview: boolean;
  hasReview: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SellerOrderSummaryDto {
  id: string;
  listing: OrderListingSummaryDto;
  buyer: OrderBuyerSummaryDto;
  amount: number;
  currency: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  canShip: boolean;
  canDeliver: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OrderTimelineDto {
  createdAt: string;
  confirmedAt: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  refundedAt: string | null;
}

export interface OrderListingSnapshotDto {
  title: string;
  image: string;
  price: number;
  condition: ListingCondition;
  categoryId: string;
  categoryName: string | null;
}

export interface OrderPaymentSummaryDto {
  id: string;
  transactionId: string;
  amount: number;
  currency: string;
  method: string;
  status: PaymentStatus;
  paidAt: string | null;
  refundedAt: string | null;
  createdAt: string;
}

export interface OrderReviewSummaryDto {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
}

export interface OrderDetailDto extends OrderSummaryDto {
  buyer: OrderBuyerSummaryDto;
  listingSnapshot: OrderListingSnapshotDto | null;
  shippingAddress: ShippingAddress;
  timeline: OrderTimelineDto;
  payment: OrderPaymentSummaryDto | null;
  review: OrderReviewSummaryDto | null;
  cancellationReason: string | null;
  refundReason: string | null;
  canPay: boolean;
  canCancel: boolean;
  canShip: boolean;
}

export interface OrderListResult<T> {
  data: T[];
  meta: PaginationMeta;
}
