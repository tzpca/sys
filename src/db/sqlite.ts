import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { toSqlParams, type DbAdapter, type RunResult } from "./adapter.js";

export class SqliteAdapter implements DbAdapter {
  readonly driver = "sqlite" as const;
  private readonly db: DatabaseSync;
  private readonly nested: boolean;

  constructor(dbPath: string, existing?: DatabaseSync, nested = false) {
    if (existing) {
      this.db = existing;
    } else {
      if (dbPath !== ":memory:") {
        mkdirSync(dirname(dbPath), { recursive: true });
      }
      this.db = new DatabaseSync(dbPath);
      this.db.exec("PRAGMA foreign_keys = ON");
      if (dbPath !== ":memory:") {
        this.db.exec("PRAGMA journal_mode = WAL");
      }
      this.db.exec("PRAGMA foreign_keys = ON");
    }
    this.nested = nested;
  }

  raw(): DatabaseSync {
    return this.db;
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.db.prepare(sql).get(...toSqlParams(params)) as T | undefined;
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...toSqlParams(params)) as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const result = this.db.prepare(sql).run(...toSqlParams(params));
    return { changes: Number(result.changes) };
  }

  async transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (this.nested) {
      return fn(this);
    }
    this.db.exec("BEGIN");
    try {
      const result = await fn(new SqliteAdapter(":memory:", this.db, true));
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async foreignKeysEnabled(): Promise<boolean> {
    const row = this.db.prepare("PRAGMA foreign_keys").get() as { foreign_keys?: number } | undefined;
    return Number(row?.foreign_keys ?? 0) === 1;
  }

  async close(): Promise<void> {
    if (!this.nested) {
      this.db.close();
    }
  }
}

export function openSqlite(dbPath: string): SqliteAdapter {
  return new SqliteAdapter(dbPath);
}
