const DISPLAY_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Current UTC calendar date as `YYYY-MM-DD`. Call at the start of each test; do not cache. */
export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Offset a `YYYY-MM-DD` date by whole UTC days. */
export function addUtcDays(base: string, days: number): string {
  const [year, month, day] = base.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** First day of the UTC month `months` away from the month of `base`. */
export function firstOfUtcMonthOffset(base: string, months: number): string {
  const [year, month] = base.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 10);
}

/** Last day of the UTC month `months` away from the month of `base`. */
export function lastOfUtcMonthOffset(base: string, months: number): string {
  const [year, month] = base.split("-").map(Number);
  return new Date(Date.UTC(year, month + months, 0)).toISOString().slice(0, 10);
}

/** Format a date-only `YYYY-MM-DD` value as `MMM D, YYYY` without using app formatters. */
export function formatUtcDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) {
    throw new Error(`Expected YYYY-MM-DD, got ${iso}`);
  }
  const month = DISPLAY_MONTHS[Number(match[2]) - 1];
  if (!month) {
    throw new Error(`Invalid month in ${iso}`);
  }
  return `${month} ${Number(match[3])}, ${match[1]}`;
}
