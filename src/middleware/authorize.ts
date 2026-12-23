import type { RequestHandler } from 'express';
import type { Types } from 'mongoose';
import type { UserRole } from '../shared/domain-enums.js';
import { AppError } from '../shared/errors.js';
import { getAuthContext, type AuthContext } from './auth-context.js';

export { getAuthContext, type AuthContext } from './auth-context.js';

/** Restrict a route to one or more live roles; claims can never satisfy this guard. */
export function authorize(...roles: [UserRole, ...UserRole[]]): RequestHandler {
  return (req, _res, next) => {
    try {
      const auth = getAuthContext(req);
      if (auth.isBanned) {
        throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
      }
      if (!roles.includes(auth.role)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Seller-only APIs require the live role to be `seller` and the live seller
 * status to be `approved`. Pending, rejected, non-seller and banned accounts
 * fail closed before any controller or service runs.
 */
export const requireApprovedSeller: RequestHandler = (req, _res, next) => {
  try {
    const auth = getAuthContext(req);
    if (auth.isBanned) {
      throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
    }
    if (auth.role !== 'seller' || auth.sellerStatus !== 'approved') {
      throw new AppError(403, 'SELLER_NOT_APPROVED', 'Seller account is not approved');
    }
    next();
  } catch (error) {
    next(error);
  }
};

export type OwnerId = string | Types.ObjectId | null | undefined;

/** Canonical ownership comparison against the authenticated live user id. */
export function isOwner(auth: Pick<AuthContext, 'userId'>, ownerId: OwnerId): boolean {
  if (ownerId === null || ownerId === undefined) {
    return false;
  }
  const owner = typeof ownerId === 'string' ? ownerId : ownerId.toHexString();
  return owner.length > 0 && owner.toLowerCase() === auth.userId.toLowerCase();
}

export interface OwnershipFailure {
  readonly code?: string;
  readonly message?: string;
}

/**
 * Enforce object-level ownership inside services. Defaults to hiding the
 * resource with `404 NOT_FOUND` so callers cannot probe other users' ids.
 */
export function assertOwnership(
  auth: Pick<AuthContext, 'userId'>,
  ownerId: OwnerId,
  failure: OwnershipFailure = {},
): void {
  if (!isOwner(auth, ownerId)) {
    throw new AppError(404, failure.code ?? 'NOT_FOUND', failure.message ?? 'Resource not found');
  }
}
