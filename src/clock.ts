let override: (() => Date) | null = null;

export function now(): Date {
  return override ? override() : new Date();
}

export function nowIso(): string {
  return now().toISOString();
}

export function todayUtc(): string {
  return now().toISOString().slice(0, 10);
}

/** Tests only: inject a deterministic clock. Pass null to restore the system clock. */
export function setClockForTests(fn: (() => Date) | null): void {
  override = fn;
}
