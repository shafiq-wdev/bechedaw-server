/** Shared server constants (not environment-dependent). */

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Maximum accepted length of a client-supplied request id. */
export const REQUEST_ID_MAX_LENGTH = 128;

/** Global JSON and URL-encoded body limit (see system architecture §6.3). */
export const BODY_LIMIT = '1mb';

/** CORS preflight cache duration in seconds. */
export const CORS_MAX_AGE_SECONDS = 600;

/** How long a graceful shutdown may take before connections are force-closed. */
export const SHUTDOWN_TIMEOUT_MS = 10_000;

/** Upper bound for a readiness database ping. */
export const DB_PING_TIMEOUT_MS = 2_000;
