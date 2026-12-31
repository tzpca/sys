import {
  assertSafeSqlNumber,
  normalizeSqlRow,
  parseExactIntegerString,
} from "./numeric.js";

export type SqlParam = string | number | bigint | null | Uint8Array;

export { normalizeSqlRow };

export interface RunResult {
  changes: number;
}

export interface DbAdapter {
  readonly driver: "sqlite" | "postgres";
  exec(sql: string): Promise<void>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T>;
  foreignKeysEnabled(): Promise<boolean>;
  close(): Promise<void>;
}

export function asBool(value: unknown): boolean {
  return value === 1 || value === true || value === 1n || value === "1";
}

export function asInt(value: unknown): number {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error("Integer value is outside the safe integer range");
    }
    return Number(value);
  }
  if (typeof value === "string" && /^-?(?:0|[1-9]\d*)$/.test(value)) {
    return parseExactIntegerString(value);
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new Error("Integer value is outside the safe integer range");
    }
    return value;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error("Integer value is outside the safe integer range");
  }
  return parsed;
}

export function parseJsonColumn(value: unknown): unknown {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    return value;
  }
  return JSON.parse(value) as unknown;
}

export function stringifyJson(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return JSON.stringify(value);
}

export function toSqlParam(value: unknown): SqlParam {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    assertSafeSqlNumber(value);
    return value;
  }
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new Error("Integer value is outside the safe integer range");
    }
    return value;
  }
  if (value instanceof Uint8Array) {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  return String(value);
}

export function toSqlParams(params: unknown[] = []): SqlParam[] {
  return params.map(toSqlParam);
}
