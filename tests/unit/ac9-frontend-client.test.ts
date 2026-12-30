import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../../src/paths.js";

describe("AC-9 Legacy frontend removed and typed client generated", () => {
  it("removes public/, builds the Vite app, and generates schema.d.ts from OpenAPI", () => {
    const root = projectRoot();
    assert.equal(existsSync(join(root, "public")), false);
    assert.equal(existsSync(join(root, "web", "src", "api", "schema.d.ts")), true);
    const schema = readFileSync(join(root, "web", "src", "api", "schema.d.ts"), "utf8");
    assert.match(schema, /export interface paths/);
    const client = readFileSync(join(root, "web", "src", "api", "client.ts"), "utf8");
    assert.match(client, /schema/);
    assert.match(client, /openapi-fetch/);
    assert.match(client, /createClient<paths>/);
    const appSource = readFileSync(join(root, "web", "src", "App.tsx"), "utf8");
    assert.equal(appSource.includes("fetch("), false);
    assert.match(appSource, /setNeedsBootstrap\(false\)/);
    assert.match(appSource, /refreshBootstrapStatus\(\)/);
    assert.match(appSource, /\/api\/v1\/auth\/bootstrap-status/);
    assert.equal(existsSync(join(root, "dist", "web", "index.html")), true);
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts: Record<string, string> };
    assert.match(pkg.scripts.build, /vite build/);
    assert.match(pkg.scripts["gen:api-types"], /openapi-typescript/);
  });
});
