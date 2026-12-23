/** Shared schema-level validation helpers. */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[+\d\s-]+$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export function isValidEmailAddress(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}

/** Digits, `+`, spaces or hyphens only, with 7–15 digits after removing separators. */
export function isValidPhoneNumber(value: string): boolean {
  if (!PHONE_PATTERN.test(value)) {
    return false;
  }
  const digits = value.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

export function isFinitePositiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function isThreeLetterCurrencyCode(value: string): boolean {
  return CURRENCY_PATTERN.test(value);
}

/**
 * Read a field from either a Mongoose document (document validation) or a
 * Mongoose query (update validators). Returns `undefined` when unavailable.
 */
export function readValidationContextField(context: unknown, field: string): unknown {
  if (typeof context !== 'object' || context === null) {
    return undefined;
  }
  if (field in context) {
    const value: unknown = Reflect.get(context, field);
    return value;
  }
  if ('get' in context) {
    const getter = Reflect.get(context, 'get');
    if (typeof getter === 'function') {
      const value: unknown = Reflect.apply(getter, context, [field]);
      return value;
    }
  }
  return undefined;
}
