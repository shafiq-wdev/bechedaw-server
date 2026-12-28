import type { Request, Response } from 'express';
import { successEnvelope, errorEnvelope } from '../../shared/envelope.js';
import { Order } from '../orders/order.model.js';
import { User } from '../users/user.model.js';

export interface UserDashboardStats {
  totalOrders: number;
  totalSpent: number;
  monthlySpending: Array<{ month: string; amount: number }>;
  orderStatusDist: Record<string, number>;
  recentOrders: Array<{
    id: string;
    status: string;
    paymentStatus: string;
    amount: number;
    createdAt: Date;
    listingTitle: string;
  }>;
}

export async function getUserDashboardHandler(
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

    const buyerId = auth.userId;

    // Total orders for this buyer
    const totalOrders = await Order.countDocuments({ buyerId });

    // Total spent
    const spendingResult = await Order.aggregate([
      { $match: { buyerId: new (require('mongoose').Types).ObjectId(buyerId) } },
      { $group: { _id: null, totalSpent: { $sum: '$amount' } } },
    ]);
    const totalSpent = spendingResult[0]?.totalSpent ?? 0;

    // Monthly spending trend (last 6 months)
    const monthlySpending = await Order.aggregate([
      {
        $match: { buyerId: new (require('mongoose').Types).ObjectId(buyerId) },
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          amount: { $sum: '$amount' },
        },
      },
      {
        $sort: { '_id.year': 1, '_id.month': 1 },
      },
      { $limit: 6 },
    ]);

    // Order status distribution
    const orderStatusDist = await Order.aggregate([
      { $match: { buyerId: new (require('mongoose').Types).ObjectId(buyerId) } },
      {
        $group: { _id: '$status', count: { $sum: 1 } },
      },
      { $sort: { _id: 1 } },
    ]);

    // Recent orders with listing titles
    const recentOrders = await Order.aggregate([
      {
        $match: { buyerId: new (require('mongoose').Types).ObjectId(buyerId) },
      },
      {
        $lookup: {
          from: 'listings',
          localField: 'listingId',
          foreignField: '_id',
          as: 'listing',
        },
      },
      { $unwind: '$listing' },
      {
        $project: {
          _id: 1,
          status: 1,
          paymentStatus: 1,
          amount: 1,
          createdAt: 1,
          listingTitle: '$listing.title',
        },
      },
      { $sort: { createdAt: -1 } },
      { $limit: 5 },
    ]);

    const stats: UserDashboardStats = {
      totalOrders,
      totalSpent,
      monthlySpending: monthlySpending.map((r: any) => ({
        month: `${r._id.year}-${r._id.month.toString().padStart(2, '0')}`,
        amount: r.amount,
      })),
      orderStatusDist: orderStatusDist.reduce(
        (acc: any, curr: any) => {
          acc[curr._id] = curr.count;
          return acc;
        },
        {} as any,
      ),
      recentOrders: recentOrders.map((o: any) => ({
        id: o._id.toString(),
        status: o.status,
        paymentStatus: o.paymentStatus,
        amount: o.amount,
        createdAt: o.createdAt,
        listingTitle: o.listingTitle ?? 'Unknown listing',
      })),
    };

    res.status(200).json(
      successEnvelope({ success: true, data: stats }),
    );
  } catch (error) {
    res.status(500).json(
      errorEnvelope('INTERNAL_SERVER_ERROR', 'Failed to fetch user dashboard', res.locals.requestId ?? 'unknown'),
    );
  }
}