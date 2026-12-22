/** Field-level validation detail included in error envelopes. */
export interface ErrorDetail {
  field: string;
  message: string;
}

export interface SuccessEnvelope<T> {
  readonly success: true;
  readonly data: T;
  readonly meta?: unknown;
}

export interface ErrorEnvelope {
  readonly success: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: ErrorDetail[];
  };
  readonly requestId: string;
}

/** Build the canonical success body: `{ success: true, data, meta? }`. */
export function successEnvelope<T>(data: T, meta?: unknown): SuccessEnvelope<T> {
  return meta === undefined ? { success: true, data } : { success: true, data, meta };
}

/** Build the canonical error body: `{ success: false, error: { code, message, details? }, requestId }`. */
export function errorEnvelope(
  code: string,
  message: string,
  requestId: string,
  details?: ErrorDetail[],
): ErrorEnvelope {
  const error: { code: string; message: string; details?: ErrorDetail[] } = { code, message };
  if (details !== undefined && details.length > 0) {
    error.details = details;
  }
  return { success: false, error, requestId };
}
