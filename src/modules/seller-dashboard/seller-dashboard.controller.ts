import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import { getSellerDashboardOverview } from './seller-dashboard.service.js';

export async function getSellerDashboardOverviewHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const overview = await getSellerDashboardOverview(getAuthContext(req));
  res.status(200).json(successEnvelope(overview));
}
