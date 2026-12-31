import pg from "pg";
import { normalizeSqlRow, toSqlParams, type DbAdapter, type RunResult } from "./adapter.js";
import { parsePgInt8, parsePgNumeric } from "./numeric.js";
import { AsyncMutex } from "./mutex.js";

const INT8_OID = 20;
const NUMERIC_OID = 1700;

function pgTypes(): pg.CustomTypesConfig {
  return {
    getTypeParser(oid, format) {
      if (format !== "binary" && oid === INT8_OID) {
        return (value: string) => parsePgInt8(value);
      }
      if (format !== "binary" && oid === NUMERIC_OID) {
        return (value: string) => parsePgNumeric(value);
      }
      return pg.types.getTypeParser(oid, format);
    },
  };
}

function normalizeResult<T>(result: pg.QueryResult): T[] {
  return result.rows.map((row) => {
    const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
    for (const field of result.fields) {
      const value = copy[field.name];
      if (value === null || value === undefined) {
        copy[field.name] = value ?? null;
        continue;
      }
      if (field.dataTypeID === INT8_OID && typeof value === "string") {
        copy[field.name] = parsePgInt8(value);
      } else if (field.dataTypeID === NUMERIC_OID && typeof value === "string") {
        copy[field.name] = parsePgNumeric(value);
      }
    }
    return normalizeSqlRow(copy) as T;
  });
}

function toPg(sql: string): string {
  let index = 0;
  return sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

export class PostgresAdapter implements DbAdapter {
  readonly driver = "postgres" as const;
  private readonly pool: pg.Pool;
  private readonly client: pg.PoolClient | null;
  private readonly nested: boolean;
  private readonly mutex: AsyncMutex;
  private readonly clientMutex: AsyncMutex;
  private clientReleased = false;

  constructor(
    connectionString: string,
    client: pg.PoolClient | null = null,
    pool?: pg.Pool,
    poolMax?: number,
    mutex?: AsyncMutex,
  ) {
    this.pool = pool ?? new pg.Pool({ connectionString, max: poolMax, types: pgTypes() });
    this.client = client;
    this.nested = client !== null;
    this.mutex = mutex ?? new AsyncMutex();
    this.clientMutex = new AsyncMutex();
  }

  private queryable(): pg.Pool | pg.PoolClient {
    if (this.client && !this.clientReleased) {
      return this.client;
    }
    return this.pool;
  }

  releaseClient(): void {
    this.clientReleased = true;
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    if (this.nested) {
      return this.clientMutex.run(fn);
    }
    return this.mutex.run(fn);
  }

  async exec(sql: string): Promise<void> {
    await this.serialized(async () => {
      await this.queryable().query(sql);
    });
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.serialized(async () => {
      const result = await this.queryable().query(toPg(sql), toSqlParams(params));
      return normalizeResult<T>(result)[0];
    });
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.serialized(async () => {
      const result = await this.queryable().query(toPg(sql), toSqlParams(params));
      return normalizeResult<T>(result);
    });
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    return this.serialized(async () => {
      const result = await this.queryable().query(toPg(sql), toSqlParams(params));
      return { changes: result.rowCount ?? 0 };
    });
  }

  async transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (this.nested && this.client) {
      return fn(this);
    }
    return this.mutex.run(async () => {
      const client = await this.pool.connect();
      const tx = new PostgresAdapter("", client, this.pool, undefined, this.mutex);
      try {
        await tx.serialized(async () => {
          await client.query("BEGIN");
        });
        const result = await fn(tx);
        await tx.serialized(async () => {
          await client.query("COMMIT");
        });
        return result;
      } catch (error) {
        await tx.serialized(async () => {
          await client.query("ROLLBACK");
        });
        throw error;
      } finally {
        tx.releaseClient();
        client.release();
      }
    });
  }

  async foreignKeysEnabled(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    if (!this.nested) {
      await this.mutex.run(async () => {
        await this.pool.end();
      });
    }
  }
}

export function openPostgres(connectionString: string, poolMax?: number): PostgresAdapter {
  return new PostgresAdapter(connectionString, null, undefined, poolMax);
}
