import type { Types } from 'mongoose';
import type {
  OrderPaymentStatus,
  OrderStatus,
  SellerStatus,
  UserRole,
} from '../../shared/domain-enums.js';

export interface SellerRatingSummary {
  average: number;
  count: number;
}

export interface UserProfileDto {
  id: string;
  name: string;
  email: string;
  profileImage: string | null;
  phone: string | null;
  address: string | null;
  role: UserRole;
  sellerStatus: SellerStatus | null;
  businessName: string | null;
  businessDescription: string | null;
  isBanned: boolean;
  wishlistCount: number;
  sellerRating: SellerRatingSummary;
  createdAt: string;
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  profileImage: string | null;
}

export interface AdminUserSummaryDto {
  id: string;
  name: string;
  email: string;
  profileImage: string | null;
  phone: string | null;
  isBanned: boolean;
  createdAt: string;
  ordersCount: number;
}

export interface AdminUserDetailDto extends AdminUserSummaryDto {
  address: string | null;
  role: UserRole;
  sellerStatus: SellerStatus | null;
  businessName: string | null;
  businessDescription: string | null;
  wishlistCount: number;
  bannedAt: string | null;
  banReason: string | null;
  updatedAt: string;
}

export interface OrderSummaryDto {
  id: string;
  listing: { id: string; title: string; image: string | null };
  seller: { id: string; businessName: string | null; profileImage: string | null };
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

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminUserDetailResponse {
  user: AdminUserDetailDto;
  orders: OrderSummaryDto[];
  ordersMeta: PaginationMeta;
}

/** Lean `users` document as stored in MongoDB. */
export interface UserRecord {
  _id: Types.ObjectId;
  name: string;
  email: string;
  profileImage?: string | null;
  phone?: string | null;
  address?: string | null;
  role: UserRole;
  sellerStatus?: SellerStatus | null;
  businessName?: string | null;
  businessDescription?: string | null;
  isBanned: boolean;
  wishlist?: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
  bannedAt?: Date | null;
  banReason?: string | null;
  emailVerified?: boolean;
}

export interface BanUserInput {
  banned: boolean;
  reason?: string | undefined;
}

export interface PromoteUserInput {
  note?: string | undefined;
}

export interface ListAdminUsersQuery {
  q?: string | undefined;
  page: number;
  limit: number;
  sort: 'newest' | 'oldest' | 'name';
}

export interface AdminUserDetailQuery {
  ordersPage: number;
  ordersLimit: number;
}

export type SellerAccountSort = 'newest' | 'oldest' | 'name';

export interface ListSellerAccountsQuery {
  q?: string | undefined;
  sellerStatus?: SellerStatus | undefined;
  page: number;
  limit: number;
  sort: SellerAccountSort;
}

export interface SellerAccountListResult {
  records: UserRecord[];
  total: number;
}
