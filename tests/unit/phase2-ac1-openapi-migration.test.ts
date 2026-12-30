import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { openDatabase } from "../../src/db/database.js";
import { migrate } from "../../src/db/migrate.js";
import { migrationsDir, openApiYamlPath } from "../../src/paths.js";
import { createTestApp, json, tempDbPath } from "./helpers.js";

const PHASE2_PATHS = [
  "/map/config",
  "/map/features",
  "/properties/{id}/geometry",
  "/spaces/{id}/geometry",
  "/geometry/area",
  "/geometry/split-preview",
  "/spaces/{id}/split",
];

describe("Phase 2 AC-1 OpenAPI and spatial migration", () => {
  it("validates OpenAPI 3.1 and documents Phase 2 map and geometry endpoints", async () => {
    const api = (await SwaggerParser.validate(openApiYamlPath())) as { openapi?: string; paths?: Record<string, unknown> };
    assert.equal(api.openapi, "3.1.0");
    for (const path of PHASE2_PATHS) {
      assert.ok(api.paths?.[path], `missing OpenAPI path ${path}`);
    }
    const { app, db } = await createTestApp();
    try {
      const spec = await json(app, "GET", "/api/v1/openapi.json");
      assert.equal(spec.status, 200);
      assert.equal(spec.body.openapi, "3.1.0");
      for (const path of PHASE2_PATHS) {
        assert.ok(spec.body.paths[path], `served contract missing ${path}`);
      }
    } finally {
      await app.close();
      db.close();
    }
  });

  it("applies 002_spatial_geometry.sql on a fresh database and is idempotent", () => {
    const path = tempDbPath();
    const db = openDatabase(path);
    const first = migrate(db);
    assert.ok(first.includes("001_init.sql"));
    assert.ok(first.includes("002_spatial_geometry.sql"));
    const names = (db.prepare("PRAGMA table_info(properties)").all() as Array<{ name: string }>).map((column) => column.name);
    for (const column of ["latitude", "longitude", "geometry_geojson", "area_sq_meters"]) {
      assert.ok(names.includes(column), `properties missing ${column}`);
    }
    const spaceColumns = (db.prepare("PRAGMA table_info(spaces)").all() as Array<{ name: string }>).map((column) => column.name);
    assert.ok(spaceColumns.includes("area_sq_meters"));
    assert.deepEqual(migrate(db), []);
    db.close();
  });

  it("preserves Phase 1 rows when migrating an existing database", () => {
    const path = tempDbPath();
    const phase1 = openDatabase(path);
    phase1.exec(readFileSync(join(migrationsDir(), "001_init.sql"), "utf8"));
    phase1.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `);
    phase1.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)").run("001_init.sql", new Date().toISOString());
    phase1.prepare("INSERT INTO entities (id, name) VALUES (?, ?)").run("ent-keep", "North Holdings");
    phase1
      .prepare("INSERT INTO properties (id, entity_id, name, property_type) VALUES (?, ?, ?, ?)")
      .run("prop-keep", "ent-keep", "Harbor Warehouse", "commercial");
    phase1
      .prepare(
        `INSERT INTO spaces (
          id, property_id, parent_space_id, name, description, space_type, status,
          effective_from, effective_to, is_exclusive, geometry_geojson, blueprint_overlay_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run("space-keep", "prop-keep", null, "Main floor", "Open warehouse floor", "commercial", "active", "2025-01-01", null, 1, null, null);

    const ran = migrate(phase1);
    assert.deepEqual(ran, ["002_spatial_geometry.sql", "003_document_vault_ocr.sql"]);
    const property = phase1.prepare("SELECT * FROM properties WHERE id = ?").get("prop-keep") as Record<string, unknown>;
    assert.equal(property.name, "Harbor Warehouse");
    assert.equal(property.latitude, null);
    assert.equal(property.geometry_geojson, null);
    const space = phase1.prepare("SELECT * FROM spaces WHERE id = ?").get("space-keep") as Record<string, unknown>;
    assert.equal(space.name, "Main floor");
    assert.equal(space.area_sq_meters, null);
    assert.deepEqual(migrate(phase1), []);
    phase1.close();
  });
});
