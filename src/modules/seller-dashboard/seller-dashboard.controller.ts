import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { Listing } from '../listings/listing.model.js';
import { Order } from '../orders/order.model.js';

export interface SellerDashboardStats {
  totalListings: number;
  activeListings: number;
  pendingListings: number;
  soldListings: number;
  totalOrders: number;
  totalRevenue: number;
  monthlyRevenue: Array<{ month: string; revenue: number }>;
  listingStatusDist: Record<string, number>;
  popularCategories: Array<{ name: string; count: number }>;
}

export async function getSellerDashboardHandler(
  req: Request,
  res: Response,
): Promise<void> {
  try {
    const auth = (req as any).user;
    if (!auth || !auth.userId) {
      res.status(401).json(
        errorEnvelope('UNAUTHENTICATED', 'Authentication required', res.locals.requestId ?? 'unknown'),
      );
      return;
    }

    const sellerId = auth.userId;

    // Total listings for this seller
    const totalListings = await Listing.countDocuments({ sellerId });
    const activeListings = await Listing.countDocuments({ sellerId, status: 'active' });
    const pendingListings = await Listing.countDocuments({ sellerId, status: 'pending' });
    const soldListings = await Listing.countDocuments({ sellerId, status: 'sold' });

    // Total orders for this seller (as seller)
    const totalOrders = await Order.countDocuments({ sellerId });

    // Total revenue from seller's orders
    const revenueResult = await Order.aggregate([
      { $match: { sellerId: new (require('mongoose').Types).ObjectId(sellerId) } },
      { $group: { _id: null, totalRevenue: { $sum: '$amount' } } },
    ]);
    const totalRevenue = revenueResult[0]?.totalRevenue ?? 0;

    // Monthly revenue trend (last 6 months)
    const monthlyRevenue = await Order.aggregate([
      {
        $match: { sellerId: new (require('mongoose').Types).ObjectId(sellerId) },
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          revenue: { $sum: '$amount' },
        },
      },
      {
        $sort: { '_id.year': 1, '_id.month': 1 },
      },
      { $limit: 6 },
    ]);

    // Listing status distribution
    const listingStatusDist = await Listing.aggregate([
      { $match: { sellerId: new (require('mongoose').Types).ObjectId(sellerId) } },
      {
        $group: { _id: '$status', count: { $sum: 1 } },
      },
      { $sort: { _id: 1 } },
    ]);

    // Popular categories by listing count
    const popularCategories = await Listing.aggregate([
      { $match: { sellerId: new (require('mongoose').Types).ObjectId(sellerId) } },
      {
        $group: { _id: '$categoryId', count: { $sum: 1 } },
      },
      { $sort: { count: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'categories',
          localField: '_id',
          foreignField: '_id',
          as: 'category',
        },
      },
      { $unwind: '$category' },
      {
        $project: {
          name: '$category.name',
          count: 1,
        },
      },
    ]);

    const stats: SellerDashboardStats = {
      totalListings,
      activeListings,
      pendingListings,
      soldListings,
      totalOrders,
      totalRevenue,
      monthlyRevenue: monthlyRevenue.map((r: any) => ({
        month: `${r._id.year}-${r._id.month.toString().padStart(2, '0')}`,
        revenue: r.revenue,
      })),
      listingStatusDist: listingStatusDist.reduce(
        (acc: any, curr: any) => {
          acc[curr._id] = curr.count;
          return acc;
        },
        {} as any,
      ),
      popularCategories: popularCategories.map((c: any) => ({
        name: c.name ?? 'Uncategorized',
        count: c.count,
      })),
    };

    res.status(200).json(
      successEnvelope({ success: true, data: stats }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch seller dashboard', res.locals.requestId ?? 'unknown'),
    );
  }
}