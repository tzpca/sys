import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";
import { migrate } from "../../src/db/migrate.js";
import { openApiYamlPath } from "../../src/paths.js";
import { bootstrapAdmin, createTestApp, json } from "./helpers.js";

describe("AC-1 OpenAPI, pagination, and migration", () => {
  it("validates and serves OpenAPI 3.1, paginates lists, and applies migrations idempotently", async () => {
    const yaml = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(yaml.openapi, "3.1.0");
    await SwaggerParser.validate(openApiYamlPath());
    const required = [
      "/health",
      "/auth/login",
      "/entities",
      "/assets",
      "/spaces",
      "/parties",
      "/agreements",
      "/rent-roll",
      "/search",
      "/audit",
    ];
    for (const path of required) {
      assert.ok(yaml.paths[path], `missing ${path}`);
    }

    const { app, db } = await createTestApp();
    const served = await json(app, "GET", "/api/v1/openapi.json");
    assert.equal(served.status, 200);
    assert.equal(served.body.openapi, "3.1.0");
    assert.equal(served.headers["x-correlation-id"] !== undefined, true);

    const health = await json(app, "GET", "/api/v1/health");
    assert.deepEqual(health.body, { status: "ok" });

    const { cookie } = await bootstrapAdmin(app);
    await json(app, "POST", "/api/v1/entities", { legalName: "North Sample Holdings" }, { cookie });
    const list = await json(app, "GET", "/api/v1/entities?limit=10&offset=0", undefined, { cookie });
    assert.equal(list.status, 200);
    assert.equal(Array.isArray(list.body.items), true);
    assert.equal(typeof list.body.total, "number");
    assert.equal(list.body.limit, 10);
    assert.equal(list.body.offset, 0);

    assert.equal(await db.foreignKeysEnabled(), true);
    const first = await migrate(db);
    const second = await migrate(db);
    assert.deepEqual(first, []);
    assert.deepEqual(second, []);
    const tables = await db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    const names = tables.map((row) => row.name);
    for (const table of [
      "users",
      "sessions",
      "portfolios",
      "holding_entities",
      "user_entity_scopes",
      "assets",
      "spaces",
      "parties",
      "party_roles",
      "agreements",
      "agreement_versions",
      "agreement_spaces",
      "agreement_parties",
      "agreement_events",
      "audit_events",
    ]) {
      assert.ok(names.includes(table), table);
    }
    await app.close();
    await db.close();
  });
});
