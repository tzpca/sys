import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/database.js";
import { migrate } from "../../src/db/migrate.js";
import type { OcrAdapter } from "../../src/ocr/adapter.js";
import { LocalFilesystemStorageAdapter } from "../../src/storage/local.js";
import type { StorageAdapter } from "../../src/storage/adapter.js";

export interface TestApp {
  app: FastifyInstance;
  db: DatabaseSync;
  storageDir: string;
}

export async function createTestApp(
  options: { apiToken?: string | null; dbPath?: string; storage?: StorageAdapter; ocr?: OcrAdapter; storageDir?: string } = {},
): Promise<TestApp> {
  const db = openDatabase(options.dbPath ?? ":memory:");
  migrate(db);
  const storageDir = options.storageDir ?? mkdtempSync(join(tmpdir(), "sys-docs-"));
  const storage = options.storage ?? new LocalFilesystemStorageAdapter(storageDir);
  const app = await buildApp({ db, apiToken: options.apiToken ?? null, logger: false, storage, ocr: options.ocr });
  await app.ready();
  return { app, db, storageDir };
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

export function tempDbPath(): string {
  return join(mkdtempSync(join(tmpdir(), "sys-unit-")), "sys.db");
}

export async function seedMinimal(app: FastifyInstance) {
  const entity = (await json(app, "POST", "/api/v1/entities", { name: "North Holdings" })).body;
  const property = (
    await json(app, "POST", "/api/v1/properties", {
      entityId: entity.id,
      name: "Harbor Warehouse",
      propertyType: "commercial",
    })
  ).body;
  const space = (
    await json(app, "POST", "/api/v1/spaces", {
      propertyId: property.id,
      name: "Main floor",
      description: "Open warehouse floor",
      effectiveFrom: "2025-01-01",
      isExclusive: true,
    })
  ).body;
  const tenant = (
    await json(app, "POST", "/api/v1/tenants", {
      tenantType: "corporation",
      name: "Example Logistics Inc",
      contacts: [{ name: "Riley Contact", email: "riley.contact@example.com", phone: "555-0103", role: "manager" }],
      guarantors: [{ name: "Sam Guarantor", email: "sam.guarantor@example.com", phone: "555-0102" }],
    })
  ).body;
  return { entity, property, space, tenant };
}
