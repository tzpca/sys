import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, createUser, json, login, seedPortfolio } from "./helpers.js";

describe("AC-4 Immutable audit log", () => {
  it("writes scrubbed audit rows for state changes and enforces audit visibility", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const correlation = "corr-test-1";
    const created = await json(
      app,
      "POST",
      "/api/v1/entities",
      { legalName: "North Sample Holdings" },
      { cookie, "x-correlation-id": correlation },
    );
    assert.equal(created.status, 200);
    const rows = await db.all<Record<string, unknown>>("SELECT * FROM audit_events WHERE action = 'admin.entity.create'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].correlation_id, correlation);
    assert.equal(rows[0].actor_role, "owner_admin");
    assert.ok(rows[0].after_json);
    const blob = JSON.stringify(rows);
    assert.equal(blob.includes("DemoPass12ok"), false);
    assert.equal(/password/i.test(String(rows[0].after_json)), false);

    await seedPortfolio(app, cookie);
    await createUser(app, cookie, { email: "operator.demo@example.com", fullName: "Operator", role: "operator_manager" });
    await createUser(app, cookie, {
      email: "accountant.demo@example.com",
      fullName: "Accountant",
      role: "accountant_bookkeeper",
    });
    await createUser(app, cookie, { email: "viewer.demo@example.com", fullName: "Viewer", role: "viewer" });
    const operator = await login(app, "operator.demo@example.com");
    const accountant = await login(app, "accountant.demo@example.com");
    const viewer = await login(app, "viewer.demo@example.com");

    const adminAudit = await json(app, "GET", "/api/v1/audit?limit=50", undefined, { cookie });
    assert.equal(adminAudit.status, 200);
    assert.ok(adminAudit.body.total >= 1);
    const operatorAudit = await json(app, "GET", "/api/v1/audit?limit=50", undefined, { cookie: operator.cookie });
    assert.equal(operatorAudit.status, 200);
    const accountantAudit = await json(app, "GET", "/api/v1/audit?limit=50", undefined, { cookie: accountant.cookie });
    assert.equal(accountantAudit.status, 200);
    assert.equal(
      accountantAudit.body.items.every((item: { category: string }) => item.category === "financial" || item.category === "leasing"),
      true,
    );
    const viewerAudit = await json(app, "GET", "/api/v1/audit", undefined, { cookie: viewer.cookie });
    assert.equal(viewerAudit.status, 403);
    await app.close();
    await db.close();
  });

  it("records party update before-state and holdingEntityId, and masks 500 errors", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const patched = await json(
      app,
      "PATCH",
      `/api/v1/parties/${seeded.party.id}`,
      { displayName: "Example Occupant Co Updated" },
      { cookie },
    );
    assert.equal(patched.status, 200);
    const row = await db.get<Record<string, unknown>>(
      "SELECT * FROM audit_events WHERE action = 'party.update' ORDER BY occurred_at DESC LIMIT 1",
    );
    assert.equal(row?.holding_entity_id, seeded.entityA.id);
    const before = JSON.parse(String(row?.before_json));
    assert.equal(before.displayName, "Example Occupant Co");
    assert.equal(before.roles[0].role, "occupant");

    await db.close();
    const boom = await json(app, "GET", "/api/v1/assets?limit=10", undefined, { cookie });
    assert.equal(boom.status, 500);
    assert.equal(boom.body.error.message, "Internal server error");
    assert.equal(JSON.stringify(boom.body).toLowerCase().includes("closed"), false);
    await app.close();
  });
});
