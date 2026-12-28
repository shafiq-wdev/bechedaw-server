import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { getUserDashboardHandler } from './user-dashboard.controller.js';

export function createUserDashboardRouter(
  authenticate: RequestHandler = defaultAuthenticate,
): Router {
  const router = Router();

  // User dashboard overview - requires authentication
  router.get('/overview', authenticate, getUserDashboardHandler);

  return router;
}

export const userDashboardRouter = createUserDashboardRouter();