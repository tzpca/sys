import { apiError, badRequest } from "../../errors.js";

export function parseDecimalToCents(value: string): number {
  const trimmed = value.trim().replace(/,/g, "");
  const match = trimmed.match(/^([+-])?(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) {
    throw badRequest("Amount must be a decimal string with at most two fractional digits");
  }
  const sign = match[1] === "-" ? -1 : 1;
  const major = Number(match[2]);
  const frac = (match[3] ?? "").padEnd(2, "0");
  if (!Number.isInteger(major) || !/^\d{2}$/.test(frac)) {
    throw badRequest("Amount must be a decimal string with at most two fractional digits");
  }
  return sign * (major * 100 + Number(frac));
}

export function assertPositiveCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw badRequest(`${field} must be a positive integer minor-unit amount`);
  }
  return value;
}

export function assertNonNegativeCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw badRequest(`${field} must be a non-negative integer minor-unit amount`);
  }
  return value;
}

export function roundHalfUpDiv(numerator: number, denominator: number): number {
  if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator === 0) {
    throw badRequest("Invalid rounding inputs");
  }
  const sign = numerator < 0 ? -1 : 1;
  const abs = Math.abs(numerator);
  return sign * Math.floor((abs + Math.floor(denominator / 2)) / denominator);
}

export function applyPercentBps(amountCents: number, percentBps: number): number {
  return roundHalfUpDiv(amountCents * (10000 + percentBps), 10000);
}

export function currencyMismatch(message = "Currency does not match the ledger book"): never {
  throw apiError(400, "currency_mismatch", message);
}
