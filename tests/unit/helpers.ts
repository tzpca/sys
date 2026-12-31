import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { buildApp } from "../../src/app.js";
import { migrate } from "../../src/db/migrate.js";
import { openPostgres } from "../../src/db/postgres.js";
import { openSqlite } from "../../src/db/sqlite.js";
import type { DbAdapter } from "../../src/db/adapter.js";
import { migrationsDir } from "../../src/paths.js";

if (!process.env.SYS_VAULT_ENCRYPTION_KEY) {
  process.env.SYS_VAULT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
}
if (!process.env.SYS_VAULT_DIR) {
  process.env.SYS_VAULT_DIR = mkdtempSync(join(tmpdir(), "sys-vault-"));
}
if (!process.env.SYS_OCR_ADAPTER) {
  process.env.SYS_OCR_ADAPTER = "fixture";
}

export const ADMIN_PASSWORD = "DemoPass12ok";

export interface TestApp {
  app: FastifyInstance;
  db: DbAdapter;
}

const openTestDatabases = new Set<DbAdapter>();
const adminPgUrl = process.env.SYS_PG_URL?.trim() || "";

export function usingPostgres(): boolean {
  return process.env.SYS_DB_DRIVER === "postgres";
}

export function assertPostgresRequirement(): void {
  if (process.env.SYS_REQUIRE_POSTGRES === "1") {
    if (process.env.SYS_DB_DRIVER !== "postgres" || !process.env.SYS_PG_URL?.trim()) {
      throw new Error("PostgreSQL is required for this test run");
    }
  }
  if (usingPostgres() && !process.env.SYS_PG_URL?.trim()) {
    throw new Error("SYS_PG_URL is required when SYS_DB_DRIVER=postgres");
  }
}

assertPostgresRequirement();

function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error("Invalid database identifier");
  }
  return `"${name}"`;
}

function urlForDatabase(base: string, database: string): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  return url.toString();
}

async function withAdminClient<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminPgUrl });
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function dropTestDatabase(name: string): Promise<void> {
  await withAdminClient(async (client) => {
    await client.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [name],
    );
    await client.query(`DROP DATABASE IF EXISTS ${quoteIdent(name)}`);
  });
}

export async function openTestDatabase(): Promise<DbAdapter> {
  assertPostgresRequirement();
  if (!usingPostgres()) {
    const db = openSqlite(":memory:");
    openTestDatabases.add(db);
    const close = db.close.bind(db);
    db.close = async () => {
      openTestDatabases.delete(db);
      await close();
    };
    return db;
  }
  const name = `sys_t_${randomBytes(8).toString("hex")}`;
  await withAdminClient(async (client) => {
    await client.query(`CREATE DATABASE ${quoteIdent(name)}`);
  });
  const db = openPostgres(urlForDatabase(adminPgUrl, name), 2);
  openTestDatabases.add(db);
  const close = db.close.bind(db);
  db.close = async () => {
    openTestDatabases.delete(db);
    await close();
    await dropTestDatabase(name);
  };
  return db;
}

export async function listTables(db: DbAdapter): Promise<string[]> {
  if (db.driver === "postgres") {
    const rows = await db.all<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
    );
    return rows.map((row) => row.name);
  }
  const rows = await db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  );
  return rows.map((row) => row.name);
}

export async function tableColumns(db: DbAdapter, table: string): Promise<Array<{ name: string; type: string }>> {
  if (db.driver === "postgres") {
    const rows = await db.all<{ name: string; type: string }>(
      `SELECT column_name AS name, data_type AS type
       FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = ?
       ORDER BY ordinal_position`,
      [table],
    );
    return rows;
  }
  const rows = await db.all<{ name: string; type: string }>(`PRAGMA table_info(${table})`);
  return rows.map((row) => ({ name: row.name, type: row.type }));
}

export function copyMigrations(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "sys-migrations-"));
  for (const file of files) {
    copyFileSync(join(migrationsDir(), file), join(dir, file));
  }
  return dir;
}

export async function withSeedDatabase<T>(fn: (openVerifyDb: () => Promise<DbAdapter>) => Promise<T>): Promise<T> {
  const previous = {
    SYS_DB_PATH: process.env.SYS_DB_PATH,
    SYS_DB_DRIVER: process.env.SYS_DB_DRIVER,
    SYS_PG_URL: process.env.SYS_PG_URL,
    SYS_SEED_DEMO_PASSWORD: process.env.SYS_SEED_DEMO_PASSWORD,
    SYS_VAULT_DIR: process.env.SYS_VAULT_DIR,
    SYS_VAULT_ENCRYPTION_KEY: process.env.SYS_VAULT_ENCRYPTION_KEY,
  };
  const restore = () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    if (usingPostgres()) {
      const db = await openTestDatabase();
      const isolatedUrl = urlForDatabase(
        adminPgUrl,
        (await db.get<{ name: string }>("SELECT current_database() AS name"))?.name ?? "",
      );
      process.env.SYS_DB_DRIVER = "postgres";
      process.env.SYS_PG_URL = isolatedUrl;
      try {
        return await fn(async () => openPostgres(isolatedUrl, 2));
      } finally {
        await db.close();
      }
    }
    process.env.SYS_DB_PATH = join(mkdtempSync(join(tmpdir(), "sys-seed-")), "demo.sqlite");
    return await fn(async () => openSqlite(process.env.SYS_DB_PATH as string));
  } finally {
    restore();
  }
}

after(async () => {
  for (const db of [...openTestDatabases]) {
    await db.close().catch(() => undefined);
  }
});

export async function createTestApp(): Promise<TestApp> {
  const db = await openTestDatabase();
  await migrate(db);
  const app = await buildApp({ db, logger: false });
  await app.ready();
  return { app, db };
}

export function cookieFrom(headers: Record<string, unknown>): string {
  const raw = headers["set-cookie"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") {
    throw new Error("Missing session cookie");
  }
  return value.split(";")[0];
}

export async function json(
  app: FastifyInstance,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: any; headers: Record<string, unknown> }> {
  const response = await app.inject({
    method: method as "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
    url,
    payload: body === undefined ? undefined : (body as Record<string, unknown>),
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
  });
  let parsed: unknown = null;
  if (response.body) {
    try {
      parsed = JSON.parse(response.body);
    } catch {
      parsed = response.body;
    }
  }
  return { status: response.statusCode, body: parsed, headers: response.headers as Record<string, unknown> };
}

export async function bootstrapAdmin(app: FastifyInstance) {
  const result = await json(app, "POST", "/api/v1/auth/bootstrap", {
    fullName: "Admin User",
    email: "admin.user@example.com",
    password: ADMIN_PASSWORD,
  });
  return { cookie: cookieFrom(result.headers), user: result.body.user, result };
}

export async function createUser(
  app: FastifyInstance,
  adminCookie: string,
  input: { email: string; fullName: string; role: string; password?: string },
) {
  return json(
    app,
    "POST",
    "/api/v1/admin/users",
    { password: ADMIN_PASSWORD, ...input },
    { cookie: adminCookie },
  );
}

export async function login(app: FastifyInstance, email: string, password = ADMIN_PASSWORD) {
  const result = await json(app, "POST", "/api/v1/auth/login", { email, password });
  return { cookie: cookieFrom(result.headers), user: result.body.user, result };
}

export async function seedPortfolio(app: FastifyInstance, cookie: string) {
  const entityA = (await json(app, "POST", "/api/v1/entities", { legalName: "North Sample Holdings" }, { cookie })).body;
  const entityB = (await json(app, "POST", "/api/v1/entities", { legalName: "South Sample Holdings" }, { cookie })).body;
  const assetA = (
    await json(
      app,
      "POST",
      "/api/v1/assets",
      { holdingEntityId: entityA.id, name: "Harbor Sample Campus", assetClass: "mixed", address: "Sample Campus North" },
      { cookie },
    )
  ).body;
  const space = (
    await json(
      app,
      "POST",
      "/api/v1/spaces",
      {
        assetId: assetA.id,
        code: "STE-100",
        name: "Sample Suite",
        spaceType: "commercial",
        effectiveFrom: "2026-01-01",
        isExclusive: true,
      },
      { cookie },
    )
  ).body;
  const party = (
    await json(
      app,
      "POST",
      "/api/v1/parties",
      {
        kind: "organization",
        displayName: "Example Occupant Co",
        email: "occupant.demo@example.com",
        roles: [{ role: "occupant", holdingEntityId: entityA.id }],
      },
      { cookie },
    )
  ).body;
  return { entityA, entityB, assetA, space, party };
}
