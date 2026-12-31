const INTEGER_TEXT = /^-?(?:0|[1-9]\d*)$/;
const INTEGRAL_NUMERIC = /^-?(?:0|[1-9]\d*)(?:\.0+)?$/;

export function parseExactIntegerString(value: string): number {
  if (!INTEGER_TEXT.test(value)) {
    throw new Error("Invalid integer value");
  }
  const parsed = BigInt(value);
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER) || parsed < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error("Integer value is outside the safe integer range");
  }
  return Number(parsed);
}

export function parsePgInt8(value: string): number {
  return parseExactIntegerString(value);
}

export function parsePgNumeric(value: string): number {
  if (value === "NaN" || value === "Infinity" || value === "-Infinity") {
    throw new Error("Numeric value is not finite");
  }
  if (INTEGRAL_NUMERIC.test(value)) {
    const integral = value.includes(".") ? value.slice(0, value.indexOf(".")) : value;
    return parseExactIntegerString(integral === "-0" ? "0" : integral);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error("Numeric value is not finite");
  }
  return parsed;
}

export function assertSafeSqlNumber(value: number): void {
  if (!Number.isFinite(value)) {
    throw new Error("Numeric value is not finite");
  }
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    throw new Error("Integer value is outside the safe integer range");
  }
}

export function normalizeSqlValue(value: unknown): unknown {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error("Integer value is outside the safe integer range");
    }
    return Number(value);
  }
  if (typeof value === "number") {
    assertSafeSqlNumber(value);
  }
  return value;
}

export function normalizeSqlRow<T>(row: T): T {
  if (row === null || row === undefined || typeof row !== "object") {
    return row;
  }
  const source = row as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    normalized[key] = normalizeSqlValue(value);
  }
  return normalized as T;
}
