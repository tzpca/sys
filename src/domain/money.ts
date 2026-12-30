import { badRequest } from "./errors.js";

const CURRENCY_RE = /^[A-Z]{3}$/;

export const DEFAULT_CURRENCY = "CAD";

export function requireCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || !Number.isSafeInteger(value)) {
    throw badRequest(`${field} must be an integer amount in minor units`);
  }
  return value;
}

export function optionalCents(value: unknown, field: string, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  return requireCents(value, field);
}

export function requireCurrency(value: unknown, fallback = DEFAULT_CURRENCY): string {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  if (typeof value !== "string" || !CURRENCY_RE.test(value)) {
    throw badRequest("currency must be an ISO-4217 code");
  }
  return value;
}

export function requireBps(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10000) {
    throw badRequest(`${field} must be an integer from 0 to 10000`);
  }
  return value;
}
