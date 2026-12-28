import { Router } from 'express';
import { successEnvelope } from '../../shared/envelope.js';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { User } from '../users/user.model.js';
import { Listing } from '../listings/listing.model.js';
import { Order } from '../orders/order.model.js';

const router = Router();

router.get('/overview', defaultAuthenticate, authorize('admin'), async (req, res) => {
  try {
    const [totalUsers, totalSellers, totalSellersPending, totalSellersApproved, totalListings, totalListingsActive, totalListingsPending, totalListingsSold, totalOrders, totalRevenue] = await Promise.all([
      User.countDocuments({}),
      User.countDocuments({ role: 'seller' }),
      User.countDocuments({ sellerStatus: 'pending' }),
      User.countDocuments({ sellerStatus: 'approved' }),
      Listing.countDocuments({}),
      Listing.countDocuments({ status: 'active' }),
      Listing.countDocuments({ status: 'pending' }),
      Listing.countDocuments({ status: 'sold' }),
      Order.countDocuments({}),
      Order.countDocuments({ paymentStatus: 'paid' }),
    ]);

    const monthlyListings = await Listing.aggregate([
      { $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]).exec();

    const monthlyOrders = await Order.aggregate([
      { $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]).exec();

    const stats = {
      totalUsers,
      totalSellers,
      totalSellersPending: totalSellersPending,
      totalSellersApproved: totalSellersApproved,
      totalListings,
      totalListingsActive: totalListingsActive,
      totalListingsPending: totalListingsPending,
      totalListingsSold: totalListingsSold,
      totalOrders,
      totalRevenue: totalRevenue,
      monthlyListings: monthlyListings || [],
      monthlyOrders: monthlyOrders || [],
    };

    res.status(200).json(successEnvelope({ success: true, data: stats }));
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch admin overview' } })
    );
  }
});

export default router;