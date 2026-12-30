import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";
import { API_ROUTE_TABLE } from "../../src/routes/api.js";
import { openApiYamlPath } from "../../src/paths.js";
import { createTestApp, json } from "./helpers.js";

const REQUIRED_PATHS = [
  "/health",
  "/openapi.json",
  "/entities",
  "/entities/{id}",
  "/properties",
  "/properties/{id}",
  "/spaces",
  "/spaces/{id}",
  "/spaces/{id}/split",
  "/hierarchy",
  "/tenants",
  "/tenants/{id}",
  "/leases",
  "/leases/{id}",
  "/payments",
  "/payments/{id}",
  "/deposits",
  "/deposits/{id}",
  "/expenses",
  "/expenses/{id}",
  "/dashboard",
  "/reminders",
];

describe("AC-1 OpenAPI, health, and contract", () => {
  it("validates openapi/openapi.yaml as OpenAPI 3.1 and documents every /api/v1 endpoint", async () => {
    const api = (await SwaggerParser.validate(openApiYamlPath())) as { openapi?: string; paths?: Record<string, unknown> };
    assert.equal(api.openapi, "3.1.0");
    const documented = Object.keys(api.paths ?? {});
    for (const path of REQUIRED_PATHS) {
      assert.ok(documented.includes(path), `missing OpenAPI path ${path}`);
    }
    const yamlDoc = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as { paths: Record<string, unknown> };
    for (const route of API_ROUTE_TABLE) {
      const openApiPath = route.path.replace("/api/v1", "").replace(/:([A-Za-z]+)/g, "{$1}");
      assert.ok(yamlDoc.paths[openApiPath], `route ${route.method} ${route.path} is not documented`);
    }
  });

  it("serves the contract at GET /api/v1/openapi.json and health at GET /api/v1/health", async () => {
    const { app, db } = await createTestApp();
    try {
      const health = await json(app, "GET", "/api/v1/health");
      assert.equal(health.status, 200);
      assert.deepEqual(health.body, { status: "ok" });

      const spec = await json(app, "GET", "/api/v1/openapi.json");
      assert.equal(spec.status, 200);
      assert.equal(spec.body.openapi, "3.1.0");
      assert.ok(spec.body.paths["/health"]);
      assert.ok(spec.body.paths["/dashboard"]);
    } finally {
      await app.close();
      db.close();
    }
  });
});
