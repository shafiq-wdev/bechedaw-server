import { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/authorize.js';
import { listBuyerOrders } from '../orders/order.service.js';
import { listMyReviews } from '../reviews/review.service.js';
import {
  countBuyerOrders,
  findUserWishlistCount,
  sumBuyerPaidOrderAmount,
} from './user-dashboard.repository.js';
import type { UserDashboardOverviewDto } from './user-dashboard.types.js';

const RECENT_LIMIT = 5;

export async function getUserDashboardOverview(
  auth: AuthContext,
): Promise<UserDashboardOverviewDto> {
  const userId = new Types.ObjectId(auth.userId);
  const recentQuery = { sort: 'newest' as const, page: 1, limit: RECENT_LIMIT };

  const [totalOrders, totalAmountSpent, wishlistCount, recentOrders, recentReviews] =
    await Promise.all([
      countBuyerOrders(userId),
      sumBuyerPaidOrderAmount(userId),
      findUserWishlistCount(userId),
      listBuyerOrders(auth, recentQuery),
      listMyReviews(auth, recentQuery),
    ]);

  return {
    stats: {
      totalOrders,
      totalAmountSpent,
      wishlistCount,
    },
    recentOrders: recentOrders.data,
    recentReviews: recentReviews.data,
  };
}
