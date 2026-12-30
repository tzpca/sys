import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

describe("AC-5 space split and historical hierarchy", () => {
  it("splits a space, preserves history, and rejects retired or leased exclusive spaces", async () => {
    const { app, db } = await createTestApp();
    try {
      const { entity, property, space, tenant } = await seedMinimal(app);
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 200000,
          startDate: "2025-01-01",
          endDate: "2025-12-31",
        })
      ).body;
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 200000,
        receivedAmountCents: 200000,
        dueDate: "2025-06-01",
        receivedDate: "2025-06-01",
        method: "etransfer",
        status: "paid",
      });
      const expense = (
        await json(app, "POST", "/api/v1/expenses", {
          scopeType: "space",
          scopeId: space.id,
          category: "maintenance",
          classification: "operating",
          frequency: "one_off",
          amountCents: 15000,
          incurredDate: "2025-06-15",
          allocations: [{ spaceId: space.id, percentageBps: 10000 }],
        })
      ).body;

      const beforeDash = await json(app, "GET", "/api/v1/dashboard?from=2025-01-01&to=2025-12-31");
      const splitConflict = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2025-06-01",
        children: [
          { name: "South half", description: "South bay" },
          { name: "North half", description: "North bay" },
        ],
      });
      assert.equal(splitConflict.status, 409);

      await json(app, "PATCH", `/api/v1/leases/${lease.id}`, { status: "ended" });
      const split = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2026-01-01",
        children: [
          { name: "South half", description: "South bay" },
          { name: "North half", description: "North bay" },
        ],
      });
      assert.equal(split.status, 201);
      assert.equal(split.body.parent.status, "retired");
      assert.equal(split.body.parent.effectiveTo, "2026-01-01");
      assert.equal(split.body.children.length, 2);
      assert.equal(split.body.children[0].parentSpaceId, space.id);
      assert.equal(split.body.children[0].description, "South bay");
      assert.equal(split.body.children[1].name, "North half");

      const again = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2026-02-01",
        children: [{ name: "A" }, { name: "B" }],
      });
      assert.equal(again.status, 409);

      const unknown = await json(app, "POST", "/api/v1/spaces/missing/split", {
        effectiveDate: "2026-01-01",
        children: [{ name: "A" }, { name: "B" }],
      });
      assert.equal(unknown.status, 404);
      const invalid = await json(app, "POST", `/api/v1/spaces/${split.body.children[0].id}/split`, {
        effectiveDate: "2026-01-01",
        children: [{ name: "Only one" }],
      });
      assert.equal(invalid.status, 400);

      const historicalLease = await json(app, "GET", `/api/v1/leases/${lease.id}`);
      assert.deepEqual(historicalLease.body.spaceIds, [space.id]);
      const payments = await json(app, "GET", `/api/v1/payments?leaseId=${lease.id}`);
      assert.equal(payments.body[0].leaseId, lease.id);
      const expenses = await json(app, "GET", `/api/v1/expenses/${expense.id}`);
      assert.equal(expenses.body.scopeId, space.id);
      assert.equal(expenses.body.allocations[0].spaceId, space.id);

      const afterDash = await json(app, "GET", "/api/v1/dashboard?from=2025-01-01&to=2025-12-31");
      assert.equal(afterDash.body.expectedRentCents, beforeDash.body.expectedRentCents);
      assert.equal(afterDash.body.receivedRentCents, beforeDash.body.receivedRentCents);
      assert.equal(afterDash.body.totalExpensesCents, beforeDash.body.totalExpensesCents);

      const hierarchy = await json(app, "GET", "/api/v1/hierarchy");
      const entityNode = hierarchy.body.entities.find((item: { id: string }) => item.id === entity.id);
      const propertyNode = entityNode.properties.find((item: { id: string }) => item.id === property.id);
      const retired = propertyNode.spaces.find((item: { id: string }) => item.id === space.id);
      assert.equal(retired.status, "retired");
      assert.equal(retired.leases[0].id, lease.id);
      assert.equal(retired.leases[0].tenantName, tenant.name);
      assert.equal(retired.children.length, 2);
    } finally {
      await app.close();
      db.close();
    }
  });
});
