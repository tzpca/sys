import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json } from "./helpers.js";

const PROPERTY_TYPES = ["residential", "commercial", "industrial", "farmland", "parking"] as const;

describe("AC-3 registry create, read, and update", () => {
  it("creates, reads, and updates entities, all property types, spaces, and tenants", async () => {
    const { app, db } = await createTestApp();
    try {
      const createdEntity = await json(app, "POST", "/api/v1/entities", { name: "North Holdings" });
      assert.equal(createdEntity.status, 201);
      const entityId = createdEntity.body.id;
      const listedEntities = await json(app, "GET", "/api/v1/entities");
      assert.equal(listedEntities.body.length, 1);
      const patchedEntity = await json(app, "PATCH", `/api/v1/entities/${entityId}`, { name: "North Holdings Ltd" });
      assert.equal(patchedEntity.body.name, "North Holdings Ltd");
      const gotEntity = await json(app, "GET", `/api/v1/entities/${entityId}`);
      assert.equal(gotEntity.body.name, "North Holdings Ltd");

      const propertyIds: string[] = [];
      for (const propertyType of PROPERTY_TYPES) {
        const created = await json(app, "POST", "/api/v1/properties", {
          entityId,
          name: `${propertyType} site`,
          propertyType,
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.propertyType, propertyType);
        propertyIds.push(created.body.id);
        const patched = await json(app, "PATCH", `/api/v1/properties/${created.body.id}`, { name: `${propertyType} renamed` });
        assert.equal(patched.body.name, `${propertyType} renamed`);
        const got = await json(app, "GET", `/api/v1/properties/${created.body.id}`);
        assert.equal(got.body.propertyType, propertyType);
      }
      const filtered = await json(app, "GET", `/api/v1/properties?entityId=${entityId}`);
      assert.equal(filtered.body.length, 5);

      const parent = await json(app, "POST", "/api/v1/spaces", {
        propertyId: propertyIds[1],
        name: "Main floor",
        description: "Warehouse floor",
        effectiveFrom: "2025-01-01",
        geometryGeoJson: null,
        blueprintOverlayJson: null,
      });
      assert.equal(parent.status, 201);
      assert.equal(parent.body.spaceType, "commercial");
      assert.equal(parent.body.parentSpaceId, null);
      assert.equal(parent.body.status, "active");
      assert.equal(parent.body.geometryGeoJson, null);
      assert.equal(parent.body.blueprintOverlayJson, null);

      const child = await json(app, "POST", "/api/v1/spaces", {
        propertyId: propertyIds[1],
        parentSpaceId: parent.body.id,
        name: "Parking stall",
        description: "Indoor stall",
        spaceType: "parking",
        effectiveFrom: "2025-01-01",
        isExclusive: true,
        geometryGeoJson: { type: "Polygon", coordinates: [] },
        blueprintOverlayJson: { layer: "stall" },
      });
      assert.equal(child.status, 201);
      assert.equal(child.body.parentSpaceId, parent.body.id);
      assert.equal(child.body.spaceType, "parking");
      assert.deepEqual(child.body.geometryGeoJson, { type: "Polygon", coordinates: [] });
      assert.deepEqual(child.body.blueprintOverlayJson, { layer: "stall" });

      const patchedSpace = await json(app, "PATCH", `/api/v1/spaces/${child.body.id}`, {
        description: "Covered indoor stall",
        geometryGeoJson: { type: "Point", coordinates: [0, 0] },
      });
      assert.equal(patchedSpace.body.description, "Covered indoor stall");
      const retired = await json(app, "PATCH", `/api/v1/spaces/${parent.body.id}`, {
        status: "retired",
        effectiveTo: "2026-01-01",
      });
      assert.equal(retired.body.status, "retired");
      assert.equal(retired.body.effectiveTo, "2026-01-01");
      const activeOnly = await json(app, "GET", `/api/v1/spaces?propertyId=${propertyIds[1]}`);
      assert.equal(activeOnly.body.some((space: { id: string }) => space.id === parent.body.id), false);
      const withRetired = await json(app, "GET", `/api/v1/spaces?propertyId=${propertyIds[1]}&includeRetired=true`);
      assert.equal(withRetired.body.some((space: { id: string }) => space.id === parent.body.id), true);

      const individual = await json(app, "POST", "/api/v1/tenants", {
        tenantType: "individual",
        name: "Alex Tenant",
        contacts: [{ name: "Alex Tenant", email: "alex.tenant@example.com", phone: "555-0101", role: "primary" }],
        guarantors: [{ name: "Sam Guarantor", email: "sam.guarantor@example.com", phone: "555-0102" }],
      });
      assert.equal(individual.status, 201);
      const corporation = await json(app, "POST", "/api/v1/tenants", {
        tenantType: "corporation",
        name: "Example Logistics Inc",
        contacts: [{ name: "Riley Contact", email: "riley.contact@example.com", phone: "555-0103" }],
        guarantors: [],
      });
      assert.equal(corporation.status, 201);
      const patchedTenant = await json(app, "PATCH", `/api/v1/tenants/${individual.body.id}`, { name: "Alex Tenant Jr" });
      assert.equal(patchedTenant.body.name, "Alex Tenant Jr");
      const gotTenant = await json(app, "GET", `/api/v1/tenants/${individual.body.id}`);
      assert.equal(gotTenant.body.contacts[0].email, "alex.tenant@example.com");
      assert.equal(gotTenant.body.guarantors[0].phone, "555-0102");
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 400 for invalid input and 404 for unknown ids", async () => {
    const { app, db } = await createTestApp();
    try {
      assert.equal((await json(app, "POST", "/api/v1/entities", {})).status, 400);
      assert.equal((await json(app, "GET", "/api/v1/entities/missing")).status, 404);
      assert.equal((await json(app, "POST", "/api/v1/properties", { name: "X", propertyType: "residential" })).status, 400);
      assert.equal((await json(app, "GET", "/api/v1/properties/missing")).status, 404);
      assert.equal((await json(app, "POST", "/api/v1/spaces", { name: "Bay" })).status, 400);
      assert.equal((await json(app, "GET", "/api/v1/spaces/missing")).status, 404);
      assert.equal((await json(app, "POST", "/api/v1/tenants", { name: "No type" })).status, 400);
      assert.equal((await json(app, "GET", "/api/v1/tenants/missing")).status, 404);
      const rewrite = await json(app, "PATCH", "/api/v1/spaces/missing", { status: "active" });
      assert.equal(rewrite.status, 404);
    } finally {
      await app.close();
      db.close();
    }
  });
});
