import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

const PARENT = {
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

const SOUTH = {
  type: "Polygon",
  coordinates: [
    [
      [56.78, 12.34],
      [56.781, 12.34],
      [56.781, 12.3405],
      [56.78, 12.3405],
      [56.78, 12.34],
    ],
  ],
};

const NORTH = {
  type: "Polygon",
  coordinates: [
    [
      [56.78, 12.3405],
      [56.781, 12.3405],
      [56.781, 12.341],
      [56.78, 12.341],
      [56.78, 12.3405],
    ],
  ],
};

const CUT = { type: "LineString", coordinates: [[56.779, 12.3405], [56.782, 12.3405]] };

describe("Phase 2 AC-4 mapped split and history", () => {
  it("splits a mapped polygon, preserves history, and keeps the verbal split body", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, tenant } = await seedMinimal(app);
      await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson: PARENT });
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
      const beforeDash = await json(app, "GET", "/api/v1/dashboard?from=2025-01-01&to=2025-12-31");

      const conflict = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2025-06-01",
        cutLine: CUT,
        children: [{ name: "South half" }, { name: "North half" }],
      });
      assert.equal(conflict.status, 409);

      await json(app, "PATCH", `/api/v1/leases/${lease.id}`, { status: "ended" });

      const preview = await json(app, "POST", "/api/v1/geometry/split-preview", {
        geometryGeoJson: PARENT,
        cutLine: CUT,
      });
      assert.equal(preview.status, 200);
      assert.equal(preview.body.polygons.length, 2);
      const stillParent = await json(app, "GET", `/api/v1/spaces/${space.id}`);
      assert.equal(stillParent.body.status, "active");

      const badCut = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2026-01-01",
        cutLine: { type: "LineString", coordinates: [[56.77, 12.33], [56.771, 12.331]] },
        children: [{ name: "South half" }, { name: "North half" }],
      });
      assert.equal(badCut.status, 400);

      const split = await json(app, "POST", `/api/v1/spaces/${space.id}/split`, {
        effectiveDate: "2026-01-01",
        cutLine: CUT,
        children: [
          { name: "South half", description: "South bay" },
          { name: "North half", description: "North bay" },
        ],
      });
      assert.equal(split.status, 201);
      assert.equal(split.body.parent.status, "retired");
      assert.equal(split.body.parent.effectiveTo, "2026-01-01");
      assert.equal(split.body.children.length, 2);
      const childArea = split.body.children[0].areaSqMeters + split.body.children[1].areaSqMeters;
      const parentArea = stillParent.body.areaSqMeters;
      assert.ok(Math.abs(childArea - parentArea) / parentArea <= 0.01);
      assert.ok(split.body.children[0].areaSqFt > 0);
      assert.ok(split.body.children[0].areaAcres > 0);

      const historicalLease = await json(app, "GET", `/api/v1/leases/${lease.id}`);
      assert.deepEqual(historicalLease.body.spaceIds, [space.id]);
      const afterDash = await json(app, "GET", "/api/v1/dashboard?from=2025-01-01&to=2025-12-31");
      assert.equal(afterDash.body.expectedRentCents, beforeDash.body.expectedRentCents);
      assert.equal(afterDash.body.receivedRentCents, beforeDash.body.receivedRentCents);

      const verbalParent = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: space.propertyId,
          name: "Verbal floor",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const verbal = await json(app, "POST", `/api/v1/spaces/${verbalParent.id}/split`, {
        effectiveDate: "2026-02-01",
        children: [
          { name: "West bay", description: "West" },
          { name: "East bay", description: "East" },
        ],
      });
      assert.equal(verbal.status, 201);
      assert.equal(verbal.body.children[0].geometryGeoJson, null);

      const explicit = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: space.propertyId,
          name: "Mapped bay",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      await json(app, "PUT", `/api/v1/spaces/${explicit.id}/geometry`, { geometryGeoJson: PARENT });
      const explicitSplit = await json(app, "POST", `/api/v1/spaces/${explicit.id}/split`, {
        effectiveDate: "2026-03-01",
        children: [
          { name: "South explicit", geometryGeoJson: SOUTH },
          { name: "North explicit", geometryGeoJson: NORTH },
        ],
      });
      assert.equal(explicitSplit.status, 201);
      assert.ok(explicitSplit.body.children[0].areaSqMeters > 0);
    } finally {
      await app.close();
      db.close();
    }
  });
});
