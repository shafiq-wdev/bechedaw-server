import { Router, type RequestHandler } from 'express';
import { authenticate as defaultAuthenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../shared/errors.js';
import {
  createCategoryHandler,
  deleteCategoryHandler,
  getCategoryHandler,
  listCategoriesHandler,
  updateCategoryHandler,
} from './category.controller.js';
import {
  categoryIdParamsSchema,
  createCategorySchema,
  listCategoriesQuerySchema,
  updateCategorySchema,
} from './category.validation.js';

/**
 * Public reads tolerate an absent/invalid token and fall back to anonymous
 * public visibility; only a verified live admin may opt into inactive rows.
 */
function optionalAuthenticate(authenticate: RequestHandler): RequestHandler {
  return (req, res, next) => {
    if (req.headers.authorization === undefined) {
      next();
      return;
    }
    try {
      authenticate(req, res, (error?: unknown) => {
        if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) {
          next();
          return;
        }
        if (error !== undefined) {
          next(error);
          return;
        }
        next();
      });
    } catch (error) {
      next(error);
    }
  };
}

export function createCategoryRouter(authenticate: RequestHandler = defaultAuthenticate): Router {
  const router = Router();

  router.get(
    '/categories',
    optionalAuthenticate(authenticate),
    validate({ query: listCategoriesQuerySchema }),
    listCategoriesHandler,
  );
  router.get('/categories/:id', validate({ params: categoryIdParamsSchema }), getCategoryHandler);

  router.post(
    '/admin/categories',
    authenticate,
    authorize('admin'),
    validate({ body: createCategorySchema }),
    createCategoryHandler,
  );
  router.patch(
    '/admin/categories/:id',
    authenticate,
    authorize('admin'),
    validate({ params: categoryIdParamsSchema, body: updateCategorySchema }),
    updateCategoryHandler,
  );
  router.delete(
    '/admin/categories/:id',
    authenticate,
    authorize('admin'),
    validate({ params: categoryIdParamsSchema }),
    deleteCategoryHandler,
  );

  return router;
}

export const categoryRouter = createCategoryRouter();
