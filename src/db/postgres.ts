import pg from "pg";
import { toSqlParams, type DbAdapter, type RunResult } from "./adapter.js";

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

  constructor(connectionString: string, client: pg.PoolClient | null = null, pool?: pg.Pool) {
    this.pool = pool ?? new pg.Pool({ connectionString });
    this.client = client;
    this.nested = client !== null;
  }

  private queryable(): pg.Pool | pg.PoolClient {
    return this.client ?? this.pool;
  }

  async exec(sql: string): Promise<void> {
    await this.queryable().query(sql);
  }

  async get<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const result = await this.queryable().query(toPg(sql), toSqlParams(params));
    return (result.rows[0] as T | undefined) ?? undefined;
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.queryable().query(toPg(sql), toSqlParams(params));
    return result.rows as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const result = await this.queryable().query(toPg(sql), toSqlParams(params));
    return { changes: result.rowCount ?? 0 };
  }

  async transaction<T>(fn: (tx: DbAdapter) => Promise<T>): Promise<T> {
    if (this.nested && this.client) {
      return fn(this);
    }
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(new PostgresAdapter("", client, this.pool));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async foreignKeysEnabled(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    if (!this.nested) {
      await this.pool.end();
    }
  }
}

export function openPostgres(connectionString: string): PostgresAdapter {
  return new PostgresAdapter(connectionString);
}
