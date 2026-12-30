import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { defaultDbPath } from "../paths.js";

export type SqlValue = string | number | bigint | null | Uint8Array;

export function resolveDbPath(explicit?: string): string {
  if (explicit) {
    return explicit;
  }
  const fromEnv = process.env.SYS_DB_PATH;
  if (fromEnv && fromEnv.trim() !== "") {
    return fromEnv;
  }
  return defaultDbPath();
}

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON");
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL");
  }
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function asBool(value: unknown): boolean {
  return value === 1 || value === true || value === 1n;
}

export function asInt(value: unknown): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  return Number(value);
}

export function parseJsonColumn(value: unknown): unknown | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value !== "string") {
    return value;
  }
  return JSON.parse(value) as unknown;
}

export function stringifyJsonColumn(value: unknown | null): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return JSON.stringify(value);
}
