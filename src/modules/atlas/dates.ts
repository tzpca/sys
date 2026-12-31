import { todayUtc } from "../../clock.js";

export function utcToday(now?: Date): string {
  return now ? now.toISOString().slice(0, 10) : todayUtc();
}

export function inHalfOpen(effectiveFrom: string, effectiveTo: string | null | undefined, asOf: string): boolean {
  return effectiveFrom <= asOf && (effectiveTo == null || effectiveTo === "" || asOf < effectiveTo);
}

export function classifyEffectiveDate(
  value: string | undefined,
  today = utcToday(),
): { ok: true; date: string } | { ok: false; code: "effective_date_backdated" | "effective_date_future" | "invalid_input"; message: string } {
  if (value === undefined || value === today) {
    return { ok: true, date: today };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { ok: false, code: "invalid_input", message: "effectiveDate must be YYYY-MM-DD" };
  }
  if (value < today) {
    return {
      ok: false,
      code: "effective_date_backdated",
      message: "Backdated map changes are not supported; changes take effect today.",
    };
  }
  return {
    ok: false,
    code: "effective_date_future",
    message: "Future-dated map changes are not supported; changes take effect today.",
  };
}
