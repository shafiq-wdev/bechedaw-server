import type { RequestHandler } from 'express';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import { Types } from 'mongoose';
import { env } from '../config/env.js';
import { SELLER_STATUSES, USER_ROLES } from '../shared/domain-enums.js';
import type { SellerStatus, UserRole } from '../shared/domain-enums.js';
import { AppError } from '../shared/errors.js';
import { User } from '../modules/users/user.model.js';
import { unauthenticatedError, type AuthContext } from './auth-context.js';

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;
const BEARER_PATTERN = /^Bearer[ \t]+(\S+)$/i;

const JWKS_TIMEOUT_MS = 5_000;
const JWKS_COOLDOWN_MS = 30_000;
const JWKS_CACHE_MAX_AGE_MS = 10 * 60_000;

export interface JwtVerifierOptions {
  readonly jwksUrl: string | URL;
  readonly issuer: string;
  readonly audience: string;
  /** Minimum wait between forced refreshes after an unknown signing key. */
  readonly cooldownDuration?: number;
  /** HTTP timeout when fetching the JWKS. */
  readonly timeoutDuration?: number;
  /** Maximum age of a cached JWKS before it is refreshed. */
  readonly cacheMaxAge?: number;
}

export interface LiveUserRecord {
  readonly _id: Types.ObjectId;
  readonly role: UserRole;
  readonly sellerStatus?: SellerStatus | null;
  readonly isBanned?: boolean | null;
}

export type LiveUserLoader = (userId: string) => Promise<LiveUserRecord | null>;

export interface AuthenticateOptions extends JwtVerifierOptions {
  /** Override used by tests to simulate database failures; production reads `users`. */
  readonly loadUser?: LiveUserLoader;
}

function serviceUnavailable(): AppError {
  return new AppError(503, 'SERVICE_UNAVAILABLE', 'Service temporarily unavailable');
}

function isTokenVerificationError(error: unknown): boolean {
  return (
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWTExpired ||
    error instanceof errors.JWTClaimValidationFailed ||
    error instanceof errors.JOSEAlgNotAllowed ||
    error instanceof errors.JOSENotSupported ||
    error instanceof errors.JWKInvalid ||
    error instanceof errors.JWKSNoMatchingKey ||
    error instanceof errors.JWKSMultipleMatchingKeys ||
    error instanceof errors.JWSSignatureVerificationFailed
  );
}

function extractBearerToken(header: string | undefined): string {
  if (typeof header !== 'string') {
    throw unauthenticatedError();
  }
  const match = BEARER_PATTERN.exec(header);
  const token = match?.[1];
  if (token === undefined || token.length === 0) {
    throw unauthenticatedError();
  }
  return token;
}

async function loadLiveUser(userId: string): Promise<LiveUserRecord | null> {
  try {
    return await User.findById(new Types.ObjectId(userId))
      .select({ _id: 1, role: 1, sellerStatus: 1, isBanned: 1 })
      .lean<LiveUserRecord | null>()
      .exec();
  } catch {
    // Database failures must not be reported as invalid credentials.
    throw serviceUnavailable();
  }
}

function normalizeSellerStatus(
  role: UserRole,
  value: SellerStatus | null | undefined,
): SellerStatus | null {
  if (role !== 'seller' || value === undefined || value === null) {
    return null;
  }
  return (SELLER_STATUSES as readonly string[]).includes(value) ? value : null;
}

/**
 * Build the authentication middleware from explicit verification settings.
 * Verification uses BetterAuth-compatible EdDSA JWTs through `jose`'s remote
 * JWKS resolver, then reloads the live user so bans/role changes apply on the
 * next request. Claims are used only for the subject identifier.
 */
export function createAuthMiddleware(options: AuthenticateOptions): RequestHandler {
  const jwks = createRemoteJWKSet(new URL(options.jwksUrl), {
    cooldownDuration: options.cooldownDuration ?? JWKS_COOLDOWN_MS,
    timeoutDuration: options.timeoutDuration ?? JWKS_TIMEOUT_MS,
    cacheMaxAge: options.cacheMaxAge ?? JWKS_CACHE_MAX_AGE_MS,
  });
  const loadUser = options.loadUser ?? loadLiveUser;

  async function verifySubject(token: string): Promise<string> {
    let subject: unknown;
    try {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ['EdDSA'],
        issuer: options.issuer,
        audience: options.audience,
        requiredClaims: ['sub', 'exp', 'iat', 'iss', 'aud'],
      });
      subject = payload.sub;
    } catch (error) {
      if (isTokenVerificationError(error)) {
        throw unauthenticatedError();
      }
      // JWKS retrieval, timeout or invalid remote key set: fail closed, never as 401.
      throw serviceUnavailable();
    }

    if (typeof subject !== 'string' || !OBJECT_ID_PATTERN.test(subject)) {
      throw unauthenticatedError();
    }
    return new Types.ObjectId(subject).toHexString();
  }

  return async (req, _res, next) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const userId = await verifySubject(token);

      let liveUser: LiveUserRecord | null;
      try {
        liveUser = await loadUser(userId);
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        throw serviceUnavailable();
      }

      if (liveUser === null) {
        throw unauthenticatedError();
      }
      if (liveUser.isBanned === true) {
        throw new AppError(403, 'ACCOUNT_BANNED', 'Account is banned');
      }
      if (!(USER_ROLES as readonly string[]).includes(liveUser.role)) {
        throw unauthenticatedError();
      }

      const role = liveUser.role;
      const auth: AuthContext = Object.freeze({
        userId,
        role,
        sellerStatus: normalizeSellerStatus(role, liveUser.sellerStatus),
        isBanned: false,
      });
      req.user = auth;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Production authentication middleware configured from validated server env. */
export const authenticate: RequestHandler = createAuthMiddleware({
  jwksUrl: env.BETTER_AUTH_JWKS_URL,
  issuer: env.BETTER_AUTH_ISSUER,
  audience: env.BETTER_AUTH_AUDIENCE,
});
