import { Router } from 'express';
import { successEnvelope } from '../../shared/envelope.js';

export const adminOverviewRouter = Router();

adminOverviewRouter.get('/overview', async (req, res) => {
  try {
    // TODO: Replace with actual MongoDB aggregation once database models are available
    // For now, return placeholder data structure matching the expected schema
    const placeholderStats = {
      totalUsers: 0,
      totalSellers: 0,
      totalSellersPending: 0,
      totalSellersApproved: 0,
      totalListings: 0,
      totalListingsActive: 0,
      totalListingsPending: 0,
      totalListingsSold: 0,
      totalOrders: 0,
      totalRevenue: 0,
      monthlyListings: [],
      monthlyOrders: [],
    };

    res.status(200).json(successEnvelope({ success: true, data: placeholderStats }));
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json(
      successEnvelope({ success: false, error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed to fetch admin overview' } })
    );
  }
});