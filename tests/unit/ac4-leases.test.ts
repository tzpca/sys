import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";

describe("AC-4 multi-space leases and exclusive overlap", () => {
  it("stores a multi-space lease with terms, escalations, notices, CAM/NNN, and COIs", async () => {
    const { app, db } = await createTestApp();
    try {
      const { property, space, tenant } = await seedMinimal(app);
      const parking = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Spot 12",
          description: "Parking spot",
          spaceType: "parking",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const created = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id, parking.id],
        leaseType: "fixed",
        monthlyRentCents: 450000,
        currency: "CAD",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        renewalNoticeDays: 60,
        terminationNoticeDays: 30,
        camNnnPassThrough: true,
        escalations: [{ effectiveDate: "2026-07-01", monthlyRentCents: 460000 }],
        cois: [{ insurer: "Example Mutual", policyRef: "POL-200", expiryDate: "2026-11-15" }],
      });
      assert.equal(created.status, 201);
      assert.deepEqual(created.body.spaceIds.sort(), [parking.id, space.id].sort());
      assert.equal(created.body.leaseType, "fixed");
      assert.equal(created.body.renewalNoticeDays, 60);
      assert.equal(created.body.terminationNoticeDays, 30);
      assert.equal(created.body.camNnnPassThrough, true);
      assert.equal(created.body.escalations[0].monthlyRentCents, 460000);
      assert.equal(created.body.cois[0].insurer, "Example Mutual");

      for (const leaseType of ["month_to_month", "holdover"] as const) {
        const extraSpace = (
          await json(app, "POST", "/api/v1/spaces", {
            propertyId: property.id,
            name: `Bay ${leaseType}`,
            description: leaseType,
            effectiveFrom: "2025-01-01",
          })
        ).body;
        const lease = await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [extraSpace.id],
          leaseType,
          monthlyRentCents: 100000,
          startDate: "2026-01-01",
        });
        assert.equal(lease.status, 201);
        assert.equal(lease.body.leaseType, leaseType);
      }

      const patched = await json(app, "PATCH", `/api/v1/leases/${created.body.id}`, { camNnnPassThrough: false });
      assert.equal(patched.body.camNnnPassThrough, false);
      const listed = await json(app, "GET", `/api/v1/leases?spaceId=${parking.id}&tenantId=${tenant.id}&status=active`);
      assert.equal(listed.body.length, 1);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 409 when an active lease overlaps another active lease on an exclusive space", async () => {
    const { app, db } = await createTestApp();
    try {
      const { property, space, tenant } = await seedMinimal(app);
      const first = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "fixed",
        monthlyRentCents: 100000,
        startDate: "2026-01-01",
        endDate: "2026-06-30",
      });
      assert.equal(first.status, 201);
      const overlap = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "fixed",
        monthlyRentCents: 110000,
        startDate: "2026-06-30",
        endDate: "2026-12-31",
      });
      assert.equal(overlap.status, 409);
      assert.equal(overlap.body.error.code, "conflict");

      const later = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "holdover",
        monthlyRentCents: 110000,
        startDate: "2026-07-01",
        endDate: null,
      });
      assert.equal(later.status, 201);
      const openEndedOverlap = await json(app, "PATCH", `/api/v1/leases/${first.body.id}`, {
        endDate: "2026-08-01",
      });
      assert.equal(openEndedOverlap.status, 409);

      const shared = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Shared yard",
          description: "Non-exclusive yard",
          isExclusive: false,
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const sharedA = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [shared.id],
        leaseType: "month_to_month",
        monthlyRentCents: 20000,
        startDate: "2026-01-01",
      });
      const sharedB = await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [shared.id],
        leaseType: "month_to_month",
        monthlyRentCents: 20000,
        startDate: "2026-01-01",
      });
      assert.equal(sharedA.status, 201);
      assert.equal(sharedB.status, 201);
    } finally {
      await app.close();
      db.close();
    }
  });
});
