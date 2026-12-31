import { badRequest } from "../../errors.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(value: unknown, field: string): string {
  const text = String(value ?? "");
  if (!ISO_DATE.test(text)) {
    throw badRequest(`${field} must be an ISO date (YYYY-MM-DD)`);
  }
  return text;
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function monthEnd(startDate: string): string {
  const [year, month] = startDate.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0));
  return last.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function wholeYearsElapsed(from: string, to: string): number {
  if (to < from) {
    return 0;
  }
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let years = ty - fy;
  if (tm < fm || (tm === fm && td < fd)) {
    years -= 1;
  }
  return Math.max(0, years);
}

export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function parseFlexibleDate(value: string, format: string): string | null {
  const raw = value.trim();
  if (format === "YYYY-MM-DD" && ISO_DATE.test(raw)) {
    return raw;
  }
  if (format === "MM/DD/YYYY") {
    const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) return null;
    return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
  }
  if (format === "DD/MM/YYYY") {
    const match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) return null;
    return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  return ISO_DATE.test(raw) ? raw : null;
}
