import { badRequest } from "./errors.js";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

export function requireDate(value: unknown, field: string): string {
  if (!isIsoDate(value)) {
    throw badRequest(`${field} must be a YYYY-MM-DD date`);
  }
  return value;
}

export function optionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return requireDate(value, field);
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
}

export function compareDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Inclusive range overlap; a null end date is open-ended. */
export function rangesOverlap(
  startA: string,
  endA: string | null,
  startB: string,
  endB: string | null,
): boolean {
  const aEnd = endA ?? "9999-12-31";
  const bEnd = endB ?? "9999-12-31";
  return startA <= bEnd && startB <= aEnd;
}

export function leaseCoversDate(startDate: string, endDate: string | null, asOf: string): boolean {
  return startDate <= asOf && (endDate === null || endDate >= asOf);
}
