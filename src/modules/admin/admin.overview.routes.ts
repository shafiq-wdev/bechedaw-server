import { Router } from 'express';
import { successEnvelope } from '../../shared/envelope.js';

const router = Router();

router.get('/overview', async (req, res) => {
  try {
    const session = req.app.get('db session');

    const [totalUsers, totalSellers, totalSellersPending, totalSellersApproved, totalListings, totalListingsActive, totalListingsPending, totalListingsSold, totalOrders, totalRevenue] = await Promise.all([
      session?.query?.countDocuments ? session.query.countDocuments('User') : 0,
      session?.query?.countDocuments ? session.query.countDocuments('User', { role: 'seller' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('User', { sellerStatus: 'pending' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('User', { sellerStatus: 'approved' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Listing') : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Listing', { status: 'active' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Listing', { status: 'pending' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Listing', { status: 'sold' }) : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Order') : 0,
      session?.query?.countDocuments ? session.query.countDocuments('Order', { paymentStatus: 'paid' }) : 0,
    ]);

    const monthlyListings = await session?.query?.aggregate ? session.query.aggregate('Listing', [
      { $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]).exec() : [];

    const monthlyOrders = await session?.query?.aggregate ? session.query.aggregate('Order', [
      { $group: { _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]).exec() : [];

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
      totalRevenue,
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