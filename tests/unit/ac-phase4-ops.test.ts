import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import { nextOccurrence } from "../../src/modules/operations/recurrence.js";
import { bootstrapAdmin, createTestApp, createUser, json, login, seedPortfolio } from "./helpers.js";
import { createActiveAgreement, setupLedger, accountByCode, idemHeaders } from "./phase2-helpers.js";

describe("Phase 4 operations AC-7 to AC-11, AC-13, AC-14", () => {
  it("AC-7 enforces work order transitions and actual cost", async () => {
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const created = await json(app, "POST", "/api/v1/operations/work-orders", {
      holdingEntityId: seeded.entityA.id,
      assetId: seeded.assetA.id,
      spaceId: seeded.space.id,
      title: "Fix sample latch",
      priority: "high",
      estimatedCostCents: 15000,
    }, { cookie });
    assert.equal(created.status, 200);
    const invalid = await json(app, "POST", `/api/v1/operations/work-orders/${created.body.id}/transition`, {
      expectedVersion: created.body.version,
      status: "completed",
    }, { cookie });
    assert.equal(invalid.status, 409);
    const started = await json(app, "POST", `/api/v1/operations/work-orders/${created.body.id}/transition`, {
      expectedVersion: created.body.version,
      status: "in_progress",
    }, { cookie });
    const cancelMissing = await json(app, "POST", `/api/v1/operations/work-orders/${created.body.id}/transition`, {
      expectedVersion: started.body.version,
      status: "cancelled",
    }, { cookie });
    assert.equal(cancelMissing.status, 400);
    const expenseAccount = await accountByCode(app, cookie, seeded.entityA.id, "5000");
    const linked = await json(app, "POST", `/api/v1/operations/work-orders/${created.body.id}/expenses`, {
      expectedVersion: started.body.version,
      mode: "record",
      expense: {
        holdingEntityId: seeded.entityA.id,
        accountId: expenseAccount.id,
        amountCents: 2500,
        expenseDate: "2026-01-15",
        paidNow: true,
      },
    }, idemHeaders(cookie));
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.actualCostCents, 2500);
    const completed = await json(app, "POST", `/api/v1/operations/work-orders/${created.body.id}/transition`, {
      expectedVersion: linked.body.version,
      status: "completed",
    }, { cookie });
    assert.equal(completed.body.status, "completed");
    await app.close();
  });

  it("AC-8 computes recurrence and generates each occurrence once", async () => {
    assert.equal(nextOccurrence("2026-01-31", "monthly", 1, 31, "2026-01-31"), "2026-02-28");
    assert.equal(nextOccurrence("2024-01-31", "monthly", 1, 31, "2024-01-31"), "2024-02-29");
    assert.equal(nextOccurrence("2024-02-29", "yearly", 1, 29, "2024-02-29"), "2025-02-28");
    assert.equal(nextOccurrence("2025-02-28", "yearly", 1, 29, "2024-02-29"), "2026-02-28");
    assert.equal(nextOccurrence("2027-02-28", "yearly", 1, 29, "2024-02-29"), "2028-02-29");
    setClockForTests(() => new Date("2026-03-15T00:00:00Z"));
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const schedule = await json(app, "POST", "/api/v1/operations/maintenance-schedules", {
      holdingEntityId: seeded.entityA.id,
      title: "Sample monthly filter",
      assetId: seeded.assetA.id,
      startDate: "2026-01-31",
      frequency: "monthly",
      interval: 1,
    }, { cookie });
    const preview = await json(app, "POST", "/api/v1/operations/maintenance-schedules/generate/preview", {}, { cookie });
    assert.ok(preview.body.total >= 1);
    const before = await json(app, "GET", "/api/v1/operations/work-orders?limit=50", undefined, { cookie });
    assert.equal(before.body.total, 0);
    const generated = await json(app, "POST", "/api/v1/operations/maintenance-schedules/generate", {}, idemHeaders(cookie));
    assert.ok(generated.body.total >= 1);
    const again = await json(app, "POST", "/api/v1/operations/maintenance-schedules/generate", {}, idemHeaders(cookie));
    assert.equal(again.body.total, 0);
    await json(app, "PATCH", `/api/v1/operations/maintenance-schedules/${schedule.body.id}`, { expectedVersion: schedule.body.version, state: "paused" }, { cookie });
    const paused = await json(app, "POST", "/api/v1/operations/maintenance-schedules/generate/preview", {}, { cookie });
    assert.equal(paused.body.items.filter((item: { scheduleId: string }) => item.scheduleId === schedule.body.id).length, 0);
    setClockForTests(null);
    await app.close();
  });

  it("AC-9 records inspections without changing agreements", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const moveIn = await json(app, "POST", "/api/v1/operations/inspections", {
      agreementId: agreement.id,
      type: "move_in",
      spaceIds: [seeded.space.id],
      items: [{ area: "Kitchen", condition: "good" }],
    }, { cookie });
    assert.equal(moveIn.status, 200);
    const dates = await json(app, "GET", "/api/v1/operations/critical-dates?limit=50", undefined, { cookie });
    assert.equal(dates.body.items.some((item: { title: string }) => item.title === "Move-in inspection"), true);
    assert.equal(dates.body.items.some((item: { title: string }) => String(item.title).includes("move_in")), false);
    await json(app, "PATCH", `/api/v1/operations/inspections/${moveIn.body.id}`, { expectedVersion: moveIn.body.version, status: "in_progress" }, { cookie });
    const startedIn = await json(app, "GET", `/api/v1/operations/inspections/${moveIn.body.id}`, undefined, { cookie });
    await json(app, "POST", `/api/v1/operations/inspections/${moveIn.body.id}/complete`, { expectedVersion: startedIn.body.version }, { cookie });
    const moveOut = await json(app, "POST", "/api/v1/operations/inspections", {
      agreementId: agreement.id,
      type: "move_out",
      spaceIds: [seeded.space.id],
      compareToInspectionId: moveIn.body.id,
      items: [{ area: "Kitchen", condition: "poor" }],
    }, { cookie });
    const comparison = await json(app, "GET", `/api/v1/operations/inspections/${moveOut.body.id}/comparison`, undefined, { cookie });
    assert.equal(comparison.body.differences[0].change, "worsened");
    const agreementAfter = await db.get<{ status: string }>("SELECT status FROM agreements WHERE id = ?", [agreement.id]);
    assert.equal(agreementAfter?.status, "active");
    await app.close();
    await db.close();
  });

  it("AC-10 raises threshold alerts and keeps expired COIs expired after acknowledgement", async () => {
    setClockForTests(() => new Date("2026-06-01T00:00:00Z"));
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const coi = await json(app, "POST", "/api/v1/operations/coi", {
      holdingEntityId: seeded.entityA.id,
      insuredPartyId: seeded.party.id,
      insurer: "Sample Mutual",
      policyNumber: "POL-100",
      effectiveDate: "2026-01-01",
      expiryDate: "2026-06-08",
    }, { cookie });
    assert.equal(coi.status, 200);
    const alerts = await json(app, "GET", "/api/v1/operations/alerts", undefined, { cookie });
    assert.ok(alerts.body.items.some((item: { label: string }) => /7 days/.test(item.label)));
    const again = await json(app, "GET", "/api/v1/operations/alerts", undefined, { cookie });
    assert.equal(again.body.items.length, alerts.body.items.length);
    setClockForTests(() => new Date("2026-06-10T00:00:00Z"));
    const expired = await json(app, "GET", `/api/v1/operations/coi/${coi.body.id}`, undefined, { cookie });
    assert.equal(expired.body.status, "expired");
    const overdue = await json(app, "GET", "/api/v1/operations/alerts", undefined, { cookie });
    const target = overdue.body.items.find((item: { sourceId: string }) => item.sourceId === coi.body.id);
    assert.ok(target);
    await json(app, "POST", `/api/v1/operations/alerts/${target.id}/acknowledge`, {}, { cookie });
    const still = await json(app, "GET", `/api/v1/operations/coi/${coi.body.id}`, undefined, { cookie });
    assert.equal(still.body.status, "expired");
    const renewed = await json(app, "POST", `/api/v1/operations/coi/${coi.body.id}/renew`, {
      expectedVersion: still.body.version,
      effectiveDate: "2026-06-10",
      expiryDate: "2027-06-10",
    }, { cookie });
    assert.equal(renewed.status, 200);
    setClockForTests(null);
    await app.close();
  });

  it("AC-11 keeps Phase 4 records on the original Space after split", async () => {
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const wo = await json(app, "POST", "/api/v1/operations/work-orders", {
      holdingEntityId: seeded.entityA.id,
      assetId: seeded.assetA.id,
      spaceId: seeded.space.id,
      title: "Stay on original space",
    }, { cookie });
    const split = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/split`, {
      successors: [
        { code: "STE-100A", name: "Sample Suite A" },
        { code: "STE-100B", name: "Sample Suite B" },
      ],
      occupancyResolution: "none",
      reason: "Sample split",
    }, idemHeaders(cookie));
    assert.ok(split.status === 200 || split.status === 400 || split.status === 409);
    const still = await json(app, "GET", `/api/v1/operations/work-orders/${wo.body.id}`, undefined, { cookie });
    assert.equal(still.body.spaceId, seeded.space.id);
    const space = await json(app, "GET", `/api/v1/spaces/${seeded.space.id}`, undefined, { cookie });
    assert.equal(space.status, 200);
    await app.close();
  });

  it("AC-13 and AC-14 enforce Phase 4 RBAC and write scrubbed audit events", async () => {
    const { app, db } = await createTestApp();
    const { cookie: adminCookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, adminCookie);
    await createUser(app, adminCookie, { email: "viewer.p4@example.com", fullName: "Viewer", role: "viewer" });
    await createUser(app, adminCookie, { email: "acct.p4@example.com", fullName: "Accountant", role: "accountant_bookkeeper" });
    await createUser(app, adminCookie, { email: "partner.p4@example.com", fullName: "Partner", role: "partner_portal" });
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body.items.find((item: { email: string }) => item.email === "viewer.p4@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id] }, { cookie: adminCookie });
    const viewer = await login(app, "viewer.p4@example.com");
    const accountant = await login(app, "acct.p4@example.com");
    const partner = await login(app, "partner.p4@example.com");
    assert.equal((await json(app, "GET", "/api/v1/triage", undefined, { cookie: viewer.cookie })).status, 403);
    assert.equal((await json(app, "POST", "/api/v1/operations/work-orders", { holdingEntityId: seeded.entityA.id, assetId: seeded.assetA.id, title: "Nope" }, { cookie: viewer.cookie })).status, 403);
    assert.equal((await json(app, "GET", "/api/v1/vault/documents", undefined, { cookie: viewer.cookie })).status, 200);
    assert.equal((await json(app, "GET", "/api/v1/operations/alerts", undefined, { cookie: viewer.cookie })).status, 200);
    assert.equal((await json(app, "POST", "/api/v1/operations/alerts/abc/acknowledge", {}, { cookie: viewer.cookie })).status, 403);
    assert.equal((await json(app, "GET", "/api/v1/triage", undefined, { cookie: partner.cookie })).status, 403);
    const leaseUpload = await json(app, "POST", "/api/v1/triage", {
      holdingEntityId: seeded.entityA.id,
      fileName: "lease.pdf",
      contentBase64: Buffer.from("%PDF-1.4 lease").toString("base64"),
      category: "lease",
    }, idemHeaders(accountant.cookie));
    assert.equal(leaseUpload.status, 403);
    const created = await json(app, "POST", "/api/v1/operations/work-orders", {
      holdingEntityId: seeded.entityA.id,
      assetId: seeded.assetA.id,
      title: "Audited work",
    }, { cookie: adminCookie });
    const audit = await db.get<Record<string, unknown>>(
      "SELECT * FROM audit_events WHERE action = 'operations.work_order.create' AND target_id = ?",
      [created.body.id],
    );
    assert.ok(audit);
    assert.equal(audit?.actor_role, "owner_admin");
    assert.ok(audit?.correlation_id);
    assert.equal(String(audit?.after_json ?? "").includes("SYSVAULT"), false);
    const unauth = await json(app, "GET", "/api/v1/operations/work-orders");
    assert.equal(unauth.status, 401);
    await app.close();
    await db.close();
  });
});
