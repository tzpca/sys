import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { normalizeSqlRow, toSqlParams, type DbAdapter, type RunResult } from "./adapter.js";
import { AsyncMutex } from "./mutex.js";

export class SqliteAdapter implements DbAdapter {
  readonly driver = "sqlite" as const;
  private readonly db: DatabaseSync;
  private readonly nested: boolean;
  private readonly mutex: AsyncMutex;

  constructor(dbPath: string, existing?: DatabaseSync, nested = false, mutex?: AsyncMutex) {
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
    this.mutex = mutex ?? new AsyncMutex();
  }

  raw(): DatabaseSync {
    return this.db;
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    if (this.nested) {
      return fn();
    }
    return this.mutex.run(fn);
  }

  async exec(sql: string): Promise<void> {
    await this.serialized(async () => {
      this.db.exec(sql);
    });
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.serialized(async () => {
      const row = this.db.prepare(sql).get(...toSqlParams(params)) as T | undefined;
      return row === undefined ? undefined : normalizeSqlRow(row);
    });
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.serialized(async () =>
      (this.db.prepare(sql).all(...toSqlParams(params)) as T[]).map((row) => normalizeSqlRow(row)),
    );
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    return this.serialized(async () => {
      const result = this.db.prepare(sql).run(...toSqlParams(params));
      return { changes: Number(result.changes) };
    });
  }

  async transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (this.nested) {
      return fn(this);
    }
    return this.mutex.run(async () => {
      this.db.exec("BEGIN");
      try {
        const result = await fn(new SqliteAdapter(":memory:", this.db, true, this.mutex));
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  async foreignKeysEnabled(): Promise<boolean> {
    return this.serialized(async () => {
      const row = this.db.prepare("PRAGMA foreign_keys").get() as { foreign_keys?: number } | undefined;
      return Number(row?.foreign_keys ?? 0) === 1;
    });
  }

  async close(): Promise<void> {
    if (!this.nested) {
      await this.mutex.run(async () => {
        this.db.close();
      });
    }
  }
}

export function openSqlite(dbPath: string): SqliteAdapter {
  return new SqliteAdapter(dbPath);
}
