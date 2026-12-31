function parseIso(date: string): { y: number; m: number; d: number } {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDays(date: string, days: number): string {
  const { y, m, d } = parseIso(date);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

export function nextOccurrence(
  current: string,
  frequency: "daily" | "weekly" | "monthly" | "yearly",
  interval: number,
  anchorDay: number,
  startDate: string,
): string {
  if (frequency === "daily") return addDays(current, interval);
  if (frequency === "weekly") return addDays(current, interval * 7);
  const start = parseIso(startDate);
  const cur = parseIso(current);
  if (frequency === "monthly") {
    let monthIndex = cur.y * 12 + (cur.m - 1) + interval;
    const year = Math.floor(monthIndex / 12);
    const month = (monthIndex % 12) + 1;
    const day = Math.min(anchorDay, daysInMonth(year, month));
    return iso(year, month, day);
  }
  const year = cur.y + interval;
  if (start.m === 2 && anchorDay === 29) {
    const day = daysInMonth(year, 2) >= 29 ? 29 : 28;
    return iso(year, 2, day);
  }
  const day = Math.min(anchorDay, daysInMonth(year, start.m));
  return iso(year, start.m, day);
}

export function firstOccurrenceOnOrAfter(
  startDate: string,
  frequency: "daily" | "weekly" | "monthly" | "yearly",
  interval: number,
  anchorDay: number,
  fromDate: string,
): string {
  let cursor = startDate;
  let guard = 0;
  while (cursor < fromDate && guard < 5000) {
    cursor = nextOccurrence(cursor, frequency, interval, anchorDay, startDate);
    guard += 1;
  }
  return cursor;
}

export function occurrencesThrough(
  startDate: string,
  frequency: "daily" | "weekly" | "monthly" | "yearly",
  interval: number,
  anchorDay: number,
  throughDate: string,
): string[] {
  const dates: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= throughDate && guard < 5000) {
    dates.push(cursor);
    cursor = nextOccurrence(cursor, frequency, interval, anchorDay, startDate);
    guard += 1;
  }
  return dates;
}
