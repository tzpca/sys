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

describe("Phase 2 AC-5 map features and config", () => {
  it("returns filterable GeoJSON features, occupancy, agreements, and unmapped spaces", async () => {
    const { app, db } = await createTestApp();
    try {
      const { entity, property, space, tenant } = await seedMinimal(app);
      const vacant = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Vacant bay",
          spaceType: "commercial",
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const shared = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Shared yard",
          spaceType: "farmland",
          isExclusive: false,
          effectiveFrom: "2025-01-01",
        })
      ).body;
      const retired = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Old floor",
          effectiveFrom: "2024-01-01",
        })
      ).body;
      await json(app, "PATCH", `/api/v1/spaces/${retired.id}`, { status: "retired", effectiveTo: "2025-01-01" });

      await json(app, "PUT", `/api/v1/properties/${property.id}/geometry`, {
        latitude: 12.3405,
        longitude: 56.7805,
        geometryGeoJson: RECT,
      });
      await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson: RECT });
      await json(app, "PUT", `/api/v1/spaces/${vacant.id}/geometry`, { geometryGeoJson: RECT });
      await json(app, "PUT", `/api/v1/spaces/${shared.id}/geometry`, { geometryGeoJson: RECT });
      await json(app, "PUT", `/api/v1/spaces/${retired.id}/geometry`, { geometryGeoJson: RECT });

      await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [space.id],
        leaseType: "fixed",
        monthlyRentCents: 100000,
        startDate: "2026-01-01",
      });
      const other = (
        await json(app, "POST", "/api/v1/tenants", {
          tenantType: "individual",
          name: "Alex Tenant",
        })
      ).body;
      await json(app, "POST", "/api/v1/leases", {
        tenantId: tenant.id,
        spaceIds: [shared.id],
        leaseType: "fixed",
        monthlyRentCents: 50000,
        startDate: "2026-01-01",
      });
      await json(app, "POST", "/api/v1/leases", {
        tenantId: other.id,
        spaceIds: [shared.id],
        leaseType: "month_to_month",
        monthlyRentCents: 40000,
        startDate: "2026-02-01",
      });

      const features = await json(app, "GET", "/api/v1/map/features");
      assert.equal(features.status, 200);
      assert.equal(features.body.type, "FeatureCollection");
      assert.ok(Array.isArray(features.body.features));
      const occupied = features.body.features.find((feature: { properties: { id: string } }) => feature.properties.id === space.id);
      assert.equal(occupied.properties.occupancyStatus, "occupied");
      assert.equal(occupied.properties.statusLabel, "OCCUPIED");
      assert.equal(occupied.properties.agreements.length, 1);
      const vacantFeature = features.body.features.find((feature: { properties: { id: string } }) => feature.properties.id === vacant.id);
      assert.equal(vacantFeature.properties.occupancyStatus, "vacant");
      assert.equal(vacantFeature.properties.agreements.length, 0);
      const sharedFeature = features.body.features.find((feature: { properties: { id: string } }) => feature.properties.id === shared.id);
      assert.equal(sharedFeature.properties.agreements.length, 2);
      assert.equal(
        features.body.features.some((feature: { properties: { id: string } }) => feature.properties.id === retired.id),
        false,
      );
      assert.ok(features.body.unmappedSpaces.every((item: { geometryGeoJson?: unknown }) => item));

      const withRetired = await json(app, "GET", "/api/v1/map/features?includeRetired=true");
      const retiredFeature = withRetired.body.features.find((feature: { properties: { id: string } }) => feature.properties.id === retired.id);
      assert.equal(retiredFeature.properties.occupancyStatus, "retired");
      assert.equal(retiredFeature.properties.statusLabel, "RETIRED");

      const byEntity = await json(app, "GET", `/api/v1/map/features?entityId=${entity.id}`);
      assert.ok(byEntity.body.features.length > 0);
      const byProperty = await json(app, "GET", `/api/v1/map/features?propertyId=${property.id}`);
      assert.ok(byProperty.body.features.every((feature: { properties: { propertyId: string } }) => feature.properties.propertyId === property.id));
      const byType = await json(app, "GET", "/api/v1/map/features?spaceType=farmland");
      assert.ok(byType.body.features.some((feature: { properties: { id: string } }) => feature.properties.id === shared.id));
      assert.equal(
        byType.body.features.some((feature: { properties: { id: string } }) => feature.properties.id === space.id),
        false,
      );

      const verbal = (
        await json(app, "POST", "/api/v1/spaces", {
          propertyId: property.id,
          name: "Verbal only",
          geometryGeoJson: { type: "Point", coordinates: [0, 0] },
        })
      ).body;
      const afterVerbal = await json(app, "GET", "/api/v1/map/features");
      assert.ok(afterVerbal.body.unmappedSpaces.some((item: { id: string }) => item.id === verbal.id));
    } finally {
      await app.close();
      db.close();
    }
  });

  it("defaults map config to offline and reflects SYS tile settings", async () => {
    const previous = {
      street: process.env.SYS_STREET_TILE_URL,
      satellite: process.env.SYS_SATELLITE_TILE_URL,
      basemap: process.env.SYS_DEFAULT_BASEMAP,
    };
    delete process.env.SYS_STREET_TILE_URL;
    delete process.env.SYS_SATELLITE_TILE_URL;
    delete process.env.SYS_DEFAULT_BASEMAP;
    const { app, db } = await createTestApp();
    try {
      const defaults = await json(app, "GET", "/api/v1/map/config");
      assert.equal(defaults.status, 200);
      assert.equal(defaults.body.streetTileUrl, null);
      assert.equal(defaults.body.satelliteTileUrl, null);
      assert.equal(defaults.body.defaultBasemap, "offline");
      assert.equal(defaults.body.defaultCenter.length, 2);

      process.env.SYS_STREET_TILE_URL = "https://tiles.example.com/street/{z}/{x}/{y}.png";
      process.env.SYS_SATELLITE_TILE_URL = "https://tiles.example.com/sat/{z}/{x}/{y}.png";
      process.env.SYS_DEFAULT_BASEMAP = "street";
      const configured = await json(app, "GET", "/api/v1/map/config");
      assert.equal(configured.body.streetTileUrl, "https://tiles.example.com/street/{z}/{x}/{y}.png");
      assert.equal(configured.body.satelliteTileUrl, "https://tiles.example.com/sat/{z}/{x}/{y}.png");
      assert.equal(configured.body.defaultBasemap, "street");
    } finally {
      await app.close();
      db.close();
      restoreEnv("SYS_STREET_TILE_URL", previous.street);
      restoreEnv("SYS_SATELLITE_TILE_URL", previous.satellite);
      restoreEnv("SYS_DEFAULT_BASEMAP", previous.basemap);
    }
  });
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
