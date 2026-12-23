import type { Types } from 'mongoose';
import type {
  ListingCondition,
  ListingStatus,
  OrderPaymentStatus,
  OrderStatus,
  SellerApplicationStatus,
  SellerStatus,
} from '../../shared/domain-enums.js';
import type { PaginationMeta, UserSummary } from '../users/user.types.js';

export interface SellerApplicationRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  status: SellerApplicationStatus;
  reviewedBy?: Types.ObjectId | null;
  reviewedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
  rejectionReason?: string | null;
}

export interface SellerApplicationDto {
  id: string;
  userId: string;
  applicant: UserSummary;
  businessName: string;
  businessDescription: string;
  hasDocument: boolean;
  status: SellerApplicationStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export interface AdminSellerSummaryDto {
  id: string;
  name: string;
  email: string;
  profileImage: string | null;
  businessName: string | null;
  phone: string | null;
  sellerStatus: SellerStatus | null;
  isBanned: boolean;
  listingsCount: number;
  totalSales: number;
  createdAt: string;
}

export interface SellerListingDto {
  id: string;
  title: string;
  description: string;
  shortDescription: string;
  images: string[];
  coverImage: string | null;
  price: number;
  currency: string;
  condition: ListingCondition;
  location: string;
  categoryId: string;
  status: ListingStatus;
  isFeatured: boolean;
  views: number;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminOrderSummaryDto {
  id: string;
  buyer: UserSummary;
  seller: {
    id: string;
    businessName: string | null;
    profileImage: string | null;
  };
  listing: {
    id: string;
    title: string;
    image: string | null;
  };
  amount: number;
  currency: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AdminSellerStatsDto {
  listingsCount: number;
  totalSales: number;
  salesCount: number;
}

export interface AdminSellerDetailDto {
  seller: AdminSellerSummaryDto;
  listings: SellerListingDto[];
  listingsMeta: PaginationMeta;
  sales: AdminOrderSummaryDto[];
  salesMeta: PaginationMeta;
  stats: AdminSellerStatsDto;
}
