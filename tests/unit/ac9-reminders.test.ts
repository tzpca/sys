import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

describe("AC-9 reminders", () => {
  it("returns lease, notice, overdue rent, and COI reminders inside the window and excludes others", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, tenant } = await seedMinimal(app);
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 125000,
          startDate: "2026-01-01",
          endDate: "2026-03-31",
          renewalNoticeDays: 20,
          terminationNoticeDays: 10,
          cois: [{ insurer: "Example Mutual", policyRef: "POL-100", expiryDate: "2026-03-05" }],
        })
      ).body;
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 125000,
        receivedAmountCents: 0,
        dueDate: "2026-02-01",
        method: "cheque",
        status: "overdue",
      });
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 125000,
        receivedAmountCents: 125000,
        dueDate: "2026-01-01",
        receivedDate: "2026-01-01",
        method: "cash",
        status: "paid",
      });

      const inWindow = await json(app, "GET", "/api/v1/reminders?asOf=2026-03-10&windowDays=30");
      assert.equal(inWindow.status, 200);
      const types = inWindow.body.map((item: { type: string }) => item.type);
      assert.ok(types.includes("lease_expiration"));
      assert.ok(types.includes("renewal_notice"));
      assert.ok(types.includes("termination_notice"));
      assert.ok(types.includes("overdue_rent"));
      assert.ok(types.includes("coi_expiry"));
      const expiration = inWindow.body.find((item: { type: string }) => item.type === "lease_expiration");
      assert.equal(expiration.date, "2026-03-31");
      assert.equal(expiration.leaseId, lease.id);
      const renewal = inWindow.body.find((item: { type: string }) => item.type === "renewal_notice");
      assert.equal(renewal.date, "2026-03-11");
      const termination = inWindow.body.find((item: { type: string }) => item.type === "termination_notice");
      assert.equal(termination.date, "2026-03-21");
      const overdue = inWindow.body.find((item: { type: string }) => item.type === "overdue_rent");
      assert.equal(overdue.date, "2026-02-01");
      const coi = inWindow.body.find((item: { type: string }) => item.type === "coi_expiry");
      assert.equal(coi.date, "2026-03-05");

      const narrow = await json(app, "GET", "/api/v1/reminders?asOf=2026-03-10&windowDays=5");
      const narrowTypes = narrow.body.map((item: { type: string }) => item.type);
      assert.equal(narrowTypes.includes("lease_expiration"), false);
      assert.ok(narrowTypes.includes("renewal_notice"));
      assert.equal(narrowTypes.includes("termination_notice"), false);
      assert.ok(narrowTypes.includes("overdue_rent"));
      assert.ok(narrowTypes.includes("coi_expiry"));

      const later = await json(app, "GET", "/api/v1/reminders?asOf=2026-04-15&windowDays=10");
      const laterTypes = later.body.map((item: { type: string }) => item.type);
      assert.equal(laterTypes.includes("lease_expiration"), false);
      assert.ok(laterTypes.includes("overdue_rent"));
      assert.ok(laterTypes.includes("coi_expiry"));
    } finally {
      await app.close();
      db.close();
    }
  });
});
