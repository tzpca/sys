import { apiError, badRequest } from "../../errors.js";
import { addCents } from "../../money.js";

export function parseDecimalToCents(value: string): number {
  const trimmed = value.trim().replace(/,/g, "");
  const match = trimmed.match(/^([+-])?(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) {
    throw badRequest("Amount must be a decimal string with at most two fractional digits");
  }
  const sign = match[1] === "-" ? -1n : 1n;
  const frac = (match[3] ?? "").padEnd(2, "0");
  if (!/^\d{2}$/.test(frac)) {
    throw badRequest("Amount must be a decimal string with at most two fractional digits");
  }
  const cents = sign * (BigInt(match[2]) * 100n + BigInt(frac));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER) || cents < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw badRequest("Amount must be a decimal string with at most two fractional digits");
  }
  return Number(cents);
}

export function assertPositiveCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw badRequest(`${field} must be a positive integer minor-unit amount`);
  }
  return value;
}

export function assertNonNegativeCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw badRequest(`${field} must be a non-negative integer minor-unit amount`);
  }
  return value;
}

export function assertSignedCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw badRequest(`${field} must be an integer minor-unit amount`);
  }
  return value;
}

export function roundHalfUpDiv(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw badRequest("Invalid rounding inputs");
  }
  const sign = numerator < 0 ? -1n : 1n;
  const abs = BigInt(Math.abs(numerator));
  const den = BigInt(Math.abs(denominator));
  const rounded = sign * ((abs + den / 2n) / den);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER) || rounded < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw badRequest("Invalid rounding inputs");
  }
  return Number(rounded);
}

export function applyPercentBps(amountCents: number, percentBps: number): number {
  if (!Number.isSafeInteger(amountCents) || !Number.isSafeInteger(percentBps)) {
    throw badRequest("Invalid rounding inputs");
  }
  const numerator = BigInt(amountCents) * BigInt(10000 + percentBps);
  const denominator = 10000n;
  const sign = numerator < 0n ? -1n : 1n;
  const abs = numerator < 0n ? -numerator : numerator;
  const rounded = sign * ((abs + denominator / 2n) / denominator);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER) || rounded < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw badRequest("Invalid rounding inputs");
  }
  return Number(rounded);
}

export function sumCents(values: number[]): number {
  return values.reduce((total, value) => addCents(total, value), 0);
}

export function currencyMismatch(message = "Currency does not match the ledger book"): never {
  throw apiError(400, "currency_mismatch", message);
}
