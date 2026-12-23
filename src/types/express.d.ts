import type { AuthContext } from './auth-context.js';
import type { RequestValidation } from '../middleware/validate.js';

declare global {
  namespace Express {
    interface Request {
      /**
       * Set only by `authenticate` after JWT verification and a live database
       * lookup. Controllers and services must read authorization state from here
       * (or `getAuthContext(req)`), never from request input or JWT claims.
       */
      user?: AuthContext;
      /** Parsed params/query/body attached by the route-level `validate` middleware. */
      validated?: RequestValidation;
    }
  }
}

export {};
