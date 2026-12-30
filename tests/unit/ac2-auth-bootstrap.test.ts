import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ADMIN_PASSWORD, bootstrapAdmin, createTestApp, json } from "./helpers.js";

describe("AC-2 Auth and secure bootstrap", () => {
  it("bootstraps the first owner_admin, hashes with Argon2id, and manages sessions", async () => {
    const { app, db } = await createTestApp();
    const status = await json(app, "GET", "/api/v1/auth/bootstrap-status");
    assert.equal(status.body.needsBootstrap, true);

    const boot = await bootstrapAdmin(app);
    assert.equal(boot.result.status, 200);
    const setCookie = String(boot.result.headers["set-cookie"]);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);

    const hash = await db.get<{ password_hash: string }>("SELECT password_hash FROM users LIMIT 1");
    assert.match(String(hash?.password_hash), /^\$argon2id\$/);

    const columns = await db.all<{ name: string }>("PRAGMA table_info(users)");
    const names = columns.map((column) => column.name);
    assert.ok(names.includes("mfa_enabled"));
    assert.ok(names.includes("mfa_secret_encrypted"));
    assert.ok(names.includes("mfa_recovery_codes_hash"));

    const again = await json(app, "POST", "/api/v1/auth/bootstrap", {
      fullName: "Other Admin",
      email: "other.admin@example.com",
      password: ADMIN_PASSWORD,
    });
    assert.equal(again.status, 409);

    const me = await json(app, "GET", "/api/v1/auth/me", undefined, { cookie: boot.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.body.user.role, "owner_admin");
    assert.ok(me.body.user.scopes);

    const logout = await json(app, "POST", "/api/v1/auth/logout", undefined, { cookie: boot.cookie });
    assert.equal(logout.status, 200);
    const after = await json(app, "GET", "/api/v1/auth/me", undefined, { cookie: boot.cookie });
    assert.equal(after.status, 401);

    const login = await json(app, "POST", "/api/v1/auth/login", {
      email: "admin.user@example.com",
      password: ADMIN_PASSWORD,
    });
    assert.equal(login.status, 200);
    await app.close();
    await db.close();
  });

  it("revokes sessions when an admin changes a password", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const created = await json(
      app,
      "POST",
      "/api/v1/admin/users",
      { email: "viewer.demo@example.com", fullName: "Viewer", role: "viewer", password: ADMIN_PASSWORD },
      { cookie },
    );
    const session = await json(app, "POST", "/api/v1/auth/login", {
      email: "viewer.demo@example.com",
      password: ADMIN_PASSWORD,
    });
    const viewerCookie = String(session.headers["set-cookie"]).split(";")[0];
    const me = await json(app, "GET", "/api/v1/auth/me", undefined, { cookie: viewerCookie });
    assert.equal(me.status, 200);
    await json(
      app,
      "PATCH",
      `/api/v1/admin/users/${created.body.id}`,
      { password: "NextPass12ok" },
      { cookie },
    );
    const revoked = await json(app, "GET", "/api/v1/auth/me", undefined, { cookie: viewerCookie });
    assert.equal(revoked.status, 401);
    await app.close();
    await db.close();
  });
});
