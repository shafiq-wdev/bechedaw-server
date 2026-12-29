import { Types } from 'mongoose';
import type { AuthContext } from '../../middleware/authorize.js';
import { AppError } from '../../shared/errors.js';
import { Listing } from '../listings/listing.model.js';
import { Order } from '../orders/order.model.js';
import type {
  SellerDashboardListingsDto,
  SellerDashboardOverviewDto,
} from './seller-dashboard.types.js';

const RECENT_ORDERS_LIMIT = 5;

function buildListingCounts(statusCounts: Record<string, number>): SellerDashboardListingsDto {
  // "active" in the seller overview = listings that are sellable (approved OR active status)
  // per the API contract §4.10 and business rules §14: "Total Listings (active, pending, sold)"
  const active =
    (statusCounts.active ?? 0) + (statusCounts.approved ?? 0);
  const pending = (statusCounts.pending ?? 0);
  const sold = (statusCounts.sold ?? 0);
  // "other" = listings with non-sellable statuses (rejected, and any others not in the three main buckets)
  const other =
    Object.keys(statusCounts).reduce(
      (total, status) =>
        !['active', 'approved', 'pending', 'sold'].includes(status as any)
          ? total + (statusCounts[status] ?? 0)
          : total,
      0,
    ) ?? 0;
  return { active, pending, sold, other };
}

export async function getSellerDashboardOverview(
  auth: AuthContext,
): Promise<SellerDashboardOverviewDto> {
  const sellerId = new Types.ObjectId(auth.userId);

  // Count listings by status
  const statusCounts = await Listing.aggregate<{ _id: string; count: number }>([
    { $match: { sellerId } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]).exec();
  const statusMap = Object.fromEntries(statusCounts.map((row: any) => [row._id, row.count]));

  // Total orders for this seller
  const totalOrders = await Order.countDocuments({ sellerId }).exec();

  // Total revenue from seller's paid orders
  const paidRevenueDoc = await Order.aggregate<{ salesRevenue: number }>([
    { $match: { sellerId, paymentStatus: 'paid' } },
    { $group: { _id: null, salesRevenue: { $sum: '$amount' } } },
  ]).exec();
  const salesRevenue = paidRevenueDoc[0]?.salesRevenue ?? 0;

  // Pending shipments: confirmed + paid
  const pendingShipments = await Order.countDocuments({
    sellerId,
    status: 'confirmed',
    paymentStatus: 'paid',
  }).exec();

  // Recent orders: latest 5 by createdAt
  const recentOrders = await Order.find({ sellerId })
    .sort({ createdAt: -1 })
    .limit(RECENT_ORDERS_LIMIT)
    .lean()
    .exec();

  // Monthly sales: last 12 months
  const monthlySalesRows = await Order.aggregate<{
    _id: { year: number; month: number };
    orders: number;
    revenue: number;
  }>([
    { $match: { sellerId } },
    {
      $group: {
        _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
        orders: { $sum: 1 },
        revenue: {
          $sum: {
            $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$amount', 0],
          },
        },
      },
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } },
    { $limit: 12 },
  ]).exec();

  const monthlySales = monthlySalesRows.reverse().map((row) => ({
    month: `${row._id.year}-${String(row._id.month).padStart(2, '0')}`,
    revenue: row.revenue,
    orders: row.orders,
  }));

  return {
    listings: buildListingCounts(statusMap),
    ordersReceived: totalOrders,
    salesRevenue,
    pendingShipments,
    recentOrders,
    monthlySales,
  };
}
