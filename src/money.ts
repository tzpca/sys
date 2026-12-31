import { badRequest } from "./errors.js";

export function assertSafeInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw badRequest(`${field} must be an integer minor-unit amount`);
  }
  return value;
}

export function assertCents(value: unknown, field: string): number {
  return assertSafeInteger(value, field);
}

export function addCents(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) {
    throw new Error("Monetary total is outside the safe integer range");
  }
  return sum;
}

export function assertCurrency(value: unknown, fallback = "CAD"): string {
  const currency = value === undefined || value === null || value === "" ? fallback : String(value);
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw badRequest("currency must be an ISO-4217 code");
  }
  return currency;
}

export function formatMoney(cents: number, currency: string): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  return `${sign}${currency} ${major}.${minor}`;
}
