import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json } from "./helpers.js";

describe("AC-8 dashboard KPIs and filters", () => {
  it("returns exact integer KPIs and filters by entity, property, space type, and date range", async () => {
    const { app, db } = await createTestApp();
    try {
      const entityA = (await json(app, "POST", "/api/v1/entities", { name: "North Holdings" })).body;
      const entityB = (await json(app, "POST", "/api/v1/entities", { name: "South Holdings" })).body;
      const commercial = (
        await json(app, "POST", "/api/v1/properties", {
          entityId: entityA.id,
          name: "Harbor Warehouse",
          propertyType: "commercial",
        })
      ).body;
      const parkingProperty = (
        await json(app, "POST", "/api/v1/properties", {
          entityId: entityA.id,
          name: "Lot A",
          propertyType: "parking",
        })
      ).body;
      const otherProperty = (
        await json(app, "POST", "/api/v1/properties", {
          entityId: entityB.id,
          name: "Maple Court",
          propertyType: "residential",
        })
      ).body;
      const bay = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: commercial.id,
          name: "Bay 1",
          description: "Bay",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const stall = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: parkingProperty.id,
          name: "Spot 12",
          description: "Stall",
          spaceType: "parking",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const unit = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: otherProperty.id,
          name: "Unit A",
          description: "Apartment",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const tenant = (
        await json(app, "POST", "/api/v1/tenants", { tenantType: "individual", name: "Alex Tenant" })
      ).body;
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [bay.id, stall.id],
          leaseType: "fixed",
          monthlyRentCents: 300000,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        })
      ).body;
      await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [unit.id],
        leaseType: "fixed",
        monthlyRentCents: 125000,
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 300000,
        receivedAmountCents: 300000,
        dueDate: "2026-01-01",
        receivedDate: "2026-01-02",
        method: "etransfer",
        status: "paid",
      });
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 300000,
        receivedAmountCents: 0,
        dueDate: "2026-02-01",
        method: "cheque",
        status: "nsf",
      });
      await json(app, "POST", "/api/v1/expenses", {
        scopeType: "space",
        scopeId: bay.id,
        category: "utilities",
        classification: "operating",
        frequency: "one_off",
        amountCents: 20000,
        incurredDate: "2026-01-15",
      });
      await json(app, "POST", "/api/v1/expenses", {
        scopeType: "space",
        scopeId: bay.id,
        category: "maintenance",
        classification: "capital",
        frequency: "one_off",
        amountCents: 50000,
        incurredDate: "2026-01-20",
      });
      await json(app, "POST", "/api/v1/expenses", {
        scopeType: "space",
        scopeId: unit.id,
        category: "utilities",
        classification: "operating",
        frequency: "one_off",
        amountCents: 8000,
        incurredDate: "2026-01-18",
      });

      const all = await json(app, "GET", "/api/v1/dashboard?from=2026-01-01&to=2026-01-31");
      assert.equal(all.status, 200);
      for (const key of [
        "expectedRentCents",
        "receivedRentCents",
        "totalExpensesCents",
        "operatingExpensesCents",
        "capitalExpensesCents",
        "noiCents",
        "netCashFlowCents",
        "occupancyRateBps",
        "vacancyRateBps",
      ]) {
        assert.equal(Number.isInteger(all.body[key]), true, key);
      }
      assert.equal(all.body.expectedRentCents, 300000);
      assert.equal(all.body.receivedRentCents, 300000);
      assert.equal(all.body.operatingExpensesCents, 28000);
      assert.equal(all.body.capitalExpensesCents, 50000);
      assert.equal(all.body.totalExpensesCents, 78000);
      assert.equal(all.body.noiCents, all.body.receivedRentCents - all.body.operatingExpensesCents);
      assert.equal(all.body.netCashFlowCents, all.body.receivedRentCents - all.body.totalExpensesCents);
      assert.equal(all.body.currency, "CAD");
      assert.equal(all.body.totalSpaces, 3);
      assert.equal(all.body.occupiedSpaces, 3);
      assert.equal(all.body.occupancyRateBps, 10000);
      assert.equal(all.body.vacancyRateBps, 0);
      assert.ok(Array.isArray(all.body.upcomingReminders));

      const byEntity = await json(app, "GET", `/api/v1/dashboard?entityId=${entityA.id}&from=2026-01-01&to=2026-01-31`);
      assert.equal(byEntity.body.expectedRentCents, 300000);
      assert.equal(byEntity.body.totalExpensesCents, 70000);
      assert.equal(byEntity.body.totalSpaces, 2);

      const byProperty = await json(app, "GET", `/api/v1/dashboard?propertyId=${commercial.id}&from=2026-01-01&to=2026-01-31`);
      assert.equal(byProperty.body.totalSpaces, 1);
      assert.equal(byProperty.body.totalExpensesCents, 70000);

      const byType = await json(app, "GET", "/api/v1/dashboard?spaceType=parking&from=2026-01-01&to=2026-01-31");
      assert.equal(byType.body.totalSpaces, 1);
      assert.equal(byType.body.occupiedSpaces, 1);
      assert.equal(byType.body.expectedRentCents, 300000);

      const feb = await json(app, "GET", "/api/v1/dashboard?from=2026-02-01&to=2026-02-28");
      assert.equal(feb.body.expectedRentCents, 300000);
      assert.equal(feb.body.receivedRentCents, 0);
    } finally {
      await app.close();
      db.close();
    }
  });
});
