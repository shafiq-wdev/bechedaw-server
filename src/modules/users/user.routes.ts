import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize, requireApprovedSeller } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import {
  banAdminUserHandler,
  getAdminUserHandler,
  getMe,
  listAdminUsersHandler,
  patchMe,
  patchSellerProfile,
  promoteAdminUserHandler,
} from './user.controller.js';
import {
  adminUserDetailQuerySchema,
  banUserBodySchema,
  listAdminUsersQuerySchema,
  promoteUserBodySchema,
  updateMyProfileSchema,
  updateSellerProfileSchema,
  userIdParamsSchema,
} from './user.validation.js';

export function createUserRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.get('/me', authenticate, getMe);
  router.patch('/me', authenticate, validate({ body: updateMyProfileSchema }), patchMe);
  router.patch(
    '/seller-profile',
    authenticate,
    requireApprovedSeller,
    validate({ body: updateSellerProfileSchema }),
    patchSellerProfile,
  );

  router.get(
    '/admin/users',
    authenticate,
    authorize('admin'),
    validate({ query: listAdminUsersQuerySchema }),
    listAdminUsersHandler,
  );
  router.get(
    '/admin/users/:id',
    authenticate,
    authorize('admin'),
    validate({ params: userIdParamsSchema, query: adminUserDetailQuerySchema }),
    getAdminUserHandler,
  );
  router.patch(
    '/admin/users/:id/ban',
    authenticate,
    authorize('admin'),
    validate({ params: userIdParamsSchema, body: banUserBodySchema }),
    banAdminUserHandler,
  );
  router.patch(
    '/admin/users/:id/promote',
    authenticate,
    authorize('admin'),
    validate({ params: userIdParamsSchema, body: promoteUserBodySchema }),
    promoteAdminUserHandler,
  );

  return router;
}

export const userRouter = createUserRouter();
