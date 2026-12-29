import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { getUserDashboardOverviewHandler } from './user-dashboard.controller.js';

export function createUserDashboardRouter(
  authenticate: RequestHandler = defaultAuthenticate,
): Router {
  const router = Router();

  router.get(
    '/dashboard/user/overview',
    authenticate,
    authorize('user', 'seller'),
    getUserDashboardOverviewHandler,
  );

  return router;
}

export const userDashboardRouter = createUserDashboardRouter();
