import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { openDatabase } from "../../src/db/database.js";
import { migrate } from "../../src/db/migrate.js";
import { migrationsDir, openApiYamlPath } from "../../src/paths.js";
import { createTestApp, json, tempDbPath } from "./helpers.js";

const PHASE4_PATHS = [
  "/documents",
  "/documents/{id}",
  "/documents/{id}/content",
  "/documents/{id}/links",
  "/documents/{id}/links/{linkId}",
  "/documents/{id}/scan",
  "/review-queue",
  "/review-queue/{id}",
  "/review-queue/{id}/confirm",
  "/review-queue/{id}/reject",
];

describe("Phase 4 AC-1 OpenAPI and document vault migration", () => {
  it("validates OpenAPI 3.1 and documents vault, scan, and review endpoints", async () => {
    const api = (await SwaggerParser.validate(openApiYamlPath())) as { openapi?: string; paths?: Record<string, unknown> };
    assert.equal(api.openapi, "3.1.0");
    for (const path of PHASE4_PATHS) {
      assert.ok(api.paths?.[path], `missing OpenAPI path ${path}`);
    }
    const { app, db } = await createTestApp();
    try {
      const spec = await json(app, "GET", "/api/v1/openapi.json");
      assert.equal(spec.status, 200);
      assert.equal(spec.body.openapi, "3.1.0");
      for (const path of PHASE4_PATHS) {
        assert.ok(spec.body.paths[path], `served contract missing ${path}`);
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("applies 003_document_vault_ocr.sql on a fresh database and is idempotent", () => {
    const path = tempDbPath();
    const db = openDatabase(path);
    const first = migrate(db);
    assert.ok(first.includes("001_init.sql"));
    assert.ok(first.includes("002_spatial_geometry.sql"));
    assert.ok(first.includes("003_document_vault_ocr.sql"));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
      (row) => row.name,
    );
    for (const table of ["documents", "document_links", "review_queue_items"]) {
      assert.ok(tables.includes(table), `missing table ${table}`);
    }
    assert.deepEqual(migrate(db), []);
    db.close();
  });

  it("preserves Phase 1+2 rows when migrating an existing database", () => {
    const path = tempDbPath();
    const db = openDatabase(path);
    db.exec(readFileSync(join(migrationsDir(), "001_init.sql"), "utf8"));
    db.exec(readFileSync(join(migrationsDir(), "002_spatial_geometry.sql"), "utf8"));
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `);
    db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run("001_init.sql", new Date().toISOString());
    db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run("002_spatial_geometry.sql", new Date().toISOString());
    db.prepare("INSERT INTO entities (id, name) VALUES (?, ?)").run("ent-keep", "North Holdings");
    db.prepare("INSERT INTO properties (id, entity_id, name, property_type, latitude, longitude, geometry_geojson, area_sq_meters) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
      "prop-keep",
      "ent-keep",
      "Harbor Warehouse",
      "commercial",
      null,
      null,
      null,
      null,
    );

    const ran = migrate(db);
    assert.deepEqual(ran, ["003_document_vault_ocr.sql"]);
    const property = db.prepare("SELECT * FROM properties WHERE id = ?").get("prop-keep") as Record<string, unknown>;
    assert.equal(property.name, "Harbor Warehouse");
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM documents").get() && (db.prepare("SELECT COUNT(*) AS count FROM documents").get() as { count: number }).count, 0);
    assert.deepEqual(migrate(db), []);
    db.close();
  });
});
