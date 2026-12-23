import type { Request } from 'express';
import type { SellerStatus, UserRole } from '../shared/domain-enums.js';
import { AppError } from '../shared/errors.js';

/**
 * Live authentication context attached by `authenticate`.
 * Role, seller status and ban state always come from the current `users` document,
 * never from JWT claims or request input.
 */
export interface AuthContext {
  readonly userId: string;
  readonly role: UserRole;
  readonly sellerStatus: SellerStatus | null;
  readonly isBanned: boolean;
}

export function unauthenticatedError(): AppError {
  return new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
}

/** Read the authenticated context attached by `authenticate`; fail closed when absent. */
export function getAuthContext(req: Request): AuthContext {
  const auth = req.user;
  if (auth === undefined) {
    throw unauthenticatedError();
  }
  return auth;
}
