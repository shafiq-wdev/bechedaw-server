import type { Types } from 'mongoose';
import { Listing } from '../listings/listing.model.js';
import type { SellerDashboardMonthlySalesDto } from './seller-dashboard.types.js';

const MONTHLY_SALES_MONTH_LIMIT = 12;

export async function countSellerListingsByStatus(
  sellerId: Types.ObjectId,
): Promise<Record<string, number>> {
  const rows = await Listing.aggregate<{ _id: string; count: number }>([
    { $match: { sellerId } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]).exec();
  return Object.fromEntries(rows.map((row) => [row._id, row.count]));
}

export async function countSellerOrders(sellerId: Types.ObjectId): Promise<number> {
  return Order.countDocuments({ sellerId }).exec();
}

export async function sumSellerPaidOrderAmount(sellerId: Types.ObjectId): Promise<number> {
  const rows = await Order.aggregate<{ salesRevenue: number }>([
    { $match: { sellerId, paymentStatus: 'paid' } },
    { $group: { _id: null, salesRevenue: { $sum: '$amount' } } },
  ]).exec();
  return rows[0]?.salesRevenue ?? 0;
}

export async function countSellerPendingShipments(sellerId: Types.ObjectId): Promise<number> {
  return Order.countDocuments({ sellerId, status: 'confirmed', paymentStatus: 'paid' }).exec();
}

export async function summarizeSellerMonthlySales(
  sellerId: Types.ObjectId,
): Promise<SellerDashboardMonthlySalesDto[]> {
  const rows = await Order.aggregate<{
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
    { $limit: MONTHLY_SALES_MONTH_LIMIT },
  ]).exec();

  return rows.reverse().map((row) => ({
    month: `${row._id.year}-${String(row._id.month).padStart(2, '0')}`,
    revenue: row.revenue,
    orders: row.orders,
  }));
}
