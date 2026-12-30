import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import { resolveBindHost } from "../../src/app.js";
import { createTestApp, json } from "./helpers.js";

const TEST_TOKEN = "unit-test-token";

describe("AC-10 optional bearer auth and default bind host", () => {
  it("requires a valid bearer token when SYS_API_TOKEN is set, except for health", async () => {
    const { app, db } = await createTestApp({ apiToken: TEST_TOKEN });
    try {
      const health = await json(app, "GET", "/api/v1/health");
      assert.equal(health.status, 200);

      const missing = await json(app, "GET", "/api/v1/entities");
      assert.equal(missing.status, 401);
      assert.equal(missing.body.error.code, "unauthorized");

      const invalid = await json(app, "GET", "/api/v1/entities", undefined, { authorization: "Bearer wrong-token" });
      assert.equal(invalid.status, 401);

      const ok = await json(app, "GET", "/api/v1/entities", undefined, { authorization: `Bearer ${TEST_TOKEN}` });
      assert.equal(ok.status, 200);
      const spec = await json(app, "GET", "/api/v1/openapi.json", undefined, { authorization: `Bearer ${TEST_TOKEN}` });
      assert.equal(spec.status, 200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("allows unauthenticated API access when SYS_API_TOKEN is unset", async () => {
    const { app, db } = await createTestApp({ apiToken: null });
    try {
      const listed = await json(app, "GET", "/api/v1/entities");
      assert.equal(listed.status, 200);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("defaults the bind host to 127.0.0.1 when SYS_HOST is unset", async () => {
    assert.equal(resolveBindHost({}), "127.0.0.1");
    assert.equal(resolveBindHost({ SYS_HOST: "" }), "127.0.0.1");

    const env: NodeJS.ProcessEnv = { ...process.env, SYS_DB_PATH: ":memory:", SYS_PORT: "34567" };
    delete env.SYS_HOST;
    delete env.SYS_API_TOKEN;
    const child = spawn(process.execPath, ["dist/src/server.js"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      const deadline = Date.now() + 15000;
      let bound = false;
      while (Date.now() < deadline) {
        try {
          const local = await fetch("http://127.0.0.1:34567/api/v1/health");
          if (local.ok) {
            bound = true;
            break;
          }
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      assert.equal(bound, true);
    } finally {
      child.kill("SIGTERM");
    }
  });
});
