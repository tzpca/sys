import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import { migrate } from "../../src/db/migrate.js";
import { openSqlite } from "../../src/db/sqlite.js";
import type { DbAdapter } from "../../src/db/adapter.js";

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

export async function createTestApp(): Promise<TestApp> {
  const db = openSqlite(":memory:");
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
