import type { Request, Response } from 'express';
import { getAuthContext } from '../../middleware/authorize.js';
import { successEnvelope } from '../../shared/envelope.js';
import { getUserDashboardOverview } from './user-dashboard.service.js';

export async function getUserDashboardOverviewHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const overview = await getUserDashboardOverview(getAuthContext(req));
  res.status(200).json(successEnvelope(overview));
}
