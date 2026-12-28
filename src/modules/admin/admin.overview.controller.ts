import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { User } from '../users/user.model.js';
import { Listing } from '../listings/listing.model.js';
import { Order } from '../orders/order.model.js';

export async function getAdminOverviewHandler(req: Request, res: Response): Promise<void> {
  let totalUsers = 0;
  let totalSellers = 0;
  let totalListings = 0;
  let totalOrders = 0;
  let totalRevenue = 0;
  let listingStatusDist: any = {};
  let monthlyListings: any[] = [];
  let monthlyOrders: any[] = [];
  let popularCategories: any[] = [];
  let monthlyRevenue: any[] = [];
  let pendingSellerCount = 0;
  let approvedSellerCount = 0;
  let rejectedSellerCount = 0;

  try {
    // Platform-wide statistics

    // Total counts
    totalUsers = await User.countDocuments({});
    totalSellers = await User.countDocuments({ role: 'seller' });
    totalListings = await Listing.countDocuments({});
    totalOrders = await Order.countDocuments({});

    // Revenue aggregate
    const revenueDoc = await Order.aggregate([
      { $group: { _id: null, totalRevenue: { $sum: '$amount' } } },
    ]);
    totalRevenue = revenueDoc[0]?.totalRevenue ?? 0;

    // Listing status distribution
    listingStatusDist = await Listing.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);

    // Monthly listings trend (last 12 months)
    monthlyListings = await Listing.aggregate([
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          count: { $sum: 1 },
        },
      },
      {
        $sort: { '_id.year': 1, '_id.month': 1 },
      },
      { $limit: 12 },
    ]);

    // Monthly orders trend (last 12 months)
    monthlyOrders = await Order.aggregate([
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          count: { $sum: 1 },
        },
      },
      {
        $sort: { '_id.year': 1, '_id.month': 1 },
      },
      { $limit: 12 },
    ]);

    // Popular categories by listing count (top 10)
    popularCategories = await Listing.aggregate([
      { $group: { _id: '$categoryId', count: { $sum: 1 } } },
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

    // Monthly revenue trend (last 12 months)
    monthlyRevenue = await Order.aggregate([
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
      { $limit: 12 },
    ]);

    // Seller status counts from User model (sellerStatus field)
    pendingSellerCount = await User.countDocuments({ role: 'seller', sellerStatus: 'pending' });
    approvedSellerCount = await User.countDocuments({ role: 'seller', sellerStatus: 'approved' });
    rejectedSellerCount = await User.countDocuments({ role: 'seller', sellerStatus: 'rejected' });

    const stats = {
      totalUsers,
      totalSellers,
      totalListings,
      totalOrders,
      totalRevenue: typeof totalRevenue === 'number' ? totalRevenue : 0,
      listingStatusDist: listingStatusDist.reduce(
        (acc: any, curr: any) => {
          acc[curr._id] = curr.count;
          return acc;
        },
        {} as any,
      ),
      monthlyListings,
      monthlyOrders,
      popularCategories,
      monthlyRevenue,
      pendingSellerCount,
      approvedSellerCount,
      rejectedSellerCount,
    };

    res.status(200).json(
      successEnvelope({ success: true, data: stats }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch admin overview', res.locals.requestId ?? 'unknown'),
    );
  }
}