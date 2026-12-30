import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

describe("AC-7 expenses and allocations", () => {
  it("records scoped expenses with classification, vendor, and allocations, and rejects allocations over 10000 bps", async () => {
    const { app, db } = await createTestApp();
    try {
      const { entity, property, space } = await seedMinimal(app);
      const other = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Bay 2",
          description: "Second bay",
          effectiveFrom: "2025-01-01",
        })
      ).body;

      const entityExpense = await json(app, "POST", "/api/v1/expenses", {
        scopeType: "entity",
        scopeId: entity.id,
        category: "insurance",
        classification: "operating",
        frequency: "recurring",
        amountCents: 40000,
        incurredDate: "2026-01-10",
        vendorName: "Example Mutual",
        vendorContact: "claims@example.com",
        allocations: [
          { spaceId: space.id, percentageBps: 6000 },
          { spaceId: other.id, percentageBps: 4000 },
        ],
      });
      assert.equal(entityExpense.status, 201);
      assert.equal(entityExpense.body.vendorName, "Example Mutual");
      assert.equal(entityExpense.body.allocations.length, 2);

      const propertyExpense = await json(app, "POST", "/api/v1/expenses", {
        scopeType: "property",
        scopeId: property.id,
        category: "property_tax",
        classification: "operating",
        frequency: "one_off",
        amountCents: 90000,
        incurredDate: "2026-02-01",
      });
      assert.equal(propertyExpense.status, 201);

      const spaceExpense = await json(app, "POST", "/api/v1/expenses", {
        scopeType: "space",
        scopeId: space.id,
        category: "maintenance",
        classification: "capital",
        frequency: "one_off",
        amountCents: 250000,
        incurredDate: "2026-02-10",
        vendorName: "Example Roofing",
        vendorContact: "service@example.com",
      });
      assert.equal(spaceExpense.status, 201);

      const over = await json(app, "POST", "/api/v1/expenses", {
        scopeType: "property",
        scopeId: property.id,
        category: "other",
        classification: "operating",
        frequency: "one_off",
        amountCents: 1000,
        incurredDate: "2026-03-01",
        allocations: [
          { spaceId: space.id, percentageBps: 6000 },
          { spaceId: other.id, percentageBps: 5000 },
        ],
      });
      assert.equal(over.status, 400);

      const bySpace = await json(app, "GET", `/api/v1/expenses?spaceId=${space.id}`);
      assert.equal(bySpace.body.some((row: { id: string }) => row.id === entityExpense.body.id), true);
      assert.equal(bySpace.body.some((row: { id: string }) => row.id === spaceExpense.body.id), true);

      const patched = await json(app, "PATCH", `/api/v1/expenses/${spaceExpense.body.id}`, { category: "other" });
      assert.equal(patched.body.category, "other");
      const got = await json(app, "GET", `/api/v1/expenses/${spaceExpense.body.id}`);
      assert.equal(got.body.classification, "capital");
    } finally {
      await app.close();
      db.close();
    }
  });
});
