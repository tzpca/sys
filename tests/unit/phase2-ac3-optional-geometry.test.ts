import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

const RECT = {
  type: "Polygon",
  coordinates: [
    [
      [56.78, 12.34],
      [56.781, 12.34],
      [56.781, 12.341],
      [56.78, 12.341],
      [56.78, 12.34],
    ],
  ],
};

describe("Phase 2 AC-3 optional geometry and verbal spaces", () => {
  it("keeps verbal spaces working and preserves identity when geometry is attached later", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, tenant } = await seedMinimal(app);
      assert.equal(space.geometryGeoJson, null);

      const listed = await json(app, "GET", "/api/v1/spaces");
      assert.equal(listed.status, 200);
      assert.equal(listed.body[0].id, space.id);

      const legacyCreate = await json(app, "POST", "/api/v1/spaces", {
        propertyId: space.propertyId,
        name: "Legacy stall",
        geometryGeoJson: { type: "Polygon", coordinates: [] },
      });
      assert.equal(legacyCreate.status, 201);
      assert.deepEqual(legacyCreate.body.geometryGeoJson, { type: "Polygon", coordinates: [] });

      const patched = await json(app, "PATCH", `/api/v1/spaces/${legacyCreate.body.id}`, {
        geometryGeoJson: { type: "Point", coordinates: [0, 0] },
      });
      assert.equal(patched.status, 200);
      assert.deepEqual(patched.body.geometryGeoJson, { type: "Point", coordinates: [0, 0] });

      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 125000,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        })
      ).body;
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 125000,
        receivedAmountCents: 125000,
        dueDate: "2026-01-01",
        receivedDate: "2026-01-02",
        method: "etransfer",
        status: "paid",
      });
      const expense = (
        await json(app, "POST", "/api/v1/expenses", {
          scopeType: "space",
          scopeId: space.id,
          category: "utilities",
          classification: "operating",
          frequency: "one_off",
          amountCents: 18000,
          incurredDate: "2026-01-20",
        })
      ).body;
      const beforeDash = await json(app, "GET", "/api/v1/dashboard?from=2026-01-01&to=2026-12-31");

      const attached = await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson: RECT });
      assert.equal(attached.status, 200);
      assert.equal(attached.body.id, space.id);
      assert.equal(attached.body.geometryGeoJson.type, "Polygon");
      assert.ok(attached.body.areaSqMeters > 0);

      const leaseAfter = await json(app, "GET", `/api/v1/leases/${lease.id}`);
      assert.deepEqual(leaseAfter.body.spaceIds, [space.id]);
      const payments = await json(app, "GET", `/api/v1/payments?leaseId=${lease.id}`);
      assert.equal(payments.body[0].leaseId, lease.id);
      const expenses = await json(app, "GET", `/api/v1/expenses/${expense.id}`);
      assert.equal(expenses.body.scopeId, space.id);
      const afterDash = await json(app, "GET", "/api/v1/dashboard?from=2026-01-01&to=2026-12-31");
      assert.equal(afterDash.body.expectedRentCents, beforeDash.body.expectedRentCents);
      assert.equal(afterDash.body.receivedRentCents, beforeDash.body.receivedRentCents);
      assert.equal(afterDash.body.totalExpensesCents, beforeDash.body.totalExpensesCents);
    } finally {
      await app.close();
      db.close();
    }
  });
});
