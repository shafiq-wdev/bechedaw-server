import type { OrderSummaryDto } from '../orders/order.types.js';
import type { MyReviewDto } from '../reviews/review.types.js';

export interface UserDashboardStatsDto {
  totalOrders: number;
  totalAmountSpent: number;
  wishlistCount: number;
}

export interface UserDashboardOverviewDto {
  stats: UserDashboardStatsDto;
  recentOrders: OrderSummaryDto[];
  recentReviews: MyReviewDto[];
}
