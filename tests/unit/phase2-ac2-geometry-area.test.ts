import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EARTH_RADIUS_METERS, SQ_METERS_PER_ACRE, SQ_METERS_TO_SQ_FT } from "../../src/domain/geometry.js";
import { createTestApp, json, seedMinimal } from "./helpers.js";

function rect(west: number, south: number, east: number, north: number) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

function sphericalRectArea(west: number, south: number, east: number, north: number): number {
  const dLon = ((east - west) * Math.PI) / 180;
  const lat1 = (south * Math.PI) / 180;
  const lat2 = (north * Math.PI) / 180;
  return Math.abs(EARTH_RADIUS_METERS * EARTH_RADIUS_METERS * dLon * (Math.sin(lat2) - Math.sin(lat1)));
}

function assertAreaClose(actual: { areaSqMeters: number; areaSqFt: number; areaAcres: number }, expectedSqMeters: number) {
  const delta = Math.abs(actual.areaSqMeters - expectedSqMeters) / expectedSqMeters;
  assert.ok(delta <= 0.01, `area ${actual.areaSqMeters} not within 1% of ${expectedSqMeters}`);
  assert.ok(Math.abs(actual.areaSqFt - actual.areaSqMeters * SQ_METERS_TO_SQ_FT) < 1e-6);
  assert.ok(Math.abs(actual.areaAcres - actual.areaSqMeters / SQ_METERS_PER_ACRE) < 1e-9);
}

describe("Phase 2 AC-2 geometry area and validation", () => {
  it("computes geodesic area within 1% and stores it on spaces and properties", async () => {
    const { app, db } = await createTestApp();
    try {
      const { property, space } = await seedMinimal(app);
      const geometry = rect(56.78, 12.34, 56.781, 12.341);
      const expected = sphericalRectArea(56.78, 12.34, 56.781, 12.341);

      const area = await json(app, "POST", "/api/v1/geometry/area", { geometryGeoJson: geometry });
      assert.equal(area.status, 200);
      assertAreaClose(area.body, expected);

      const spaceGeom = await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson: geometry });
      assert.equal(spaceGeom.status, 200);
      assert.equal(spaceGeom.body.id, space.id);
      assertAreaClose(spaceGeom.body, expected);

      const propertyGeom = await json(app, "PUT", `/api/v1/properties/${property.id}/geometry`, {
        latitude: 12.3405,
        longitude: 56.7805,
        geometryGeoJson: geometry,
      });
      assert.equal(propertyGeom.status, 200);
      assert.equal(propertyGeom.body.latitude, 12.3405);
      assertAreaClose(propertyGeom.body, expected);

      const cleared = await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson: null });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.body.geometryGeoJson, null);
      assert.equal(cleared.body.areaSqMeters, null);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("returns 400 for invalid GeoJSON and 404 for unknown ids", async () => {
    const { app, db } = await createTestApp();
    try {
      const { space, property } = await seedMinimal(app);
      const invalid = [
        { type: "Point", coordinates: [0, 0] },
        { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1]]] },
        { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
        { type: "Polygon", coordinates: [[[0, 0], [200, 0], [200, 1], [0, 1], [0, 0]]] },
        { type: "Polygon", coordinates: [[[0, 0], [1, 0], [0, 1], [1, 1], [0, 0]]] },
        { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 0], [0, 0]]] },
        { type: "Polygon", coordinates: [[["a", 0], [1, 0], [1, 1], [0, 0]]] },
      ];
      for (const geometryGeoJson of invalid) {
        const area = await json(app, "POST", "/api/v1/geometry/area", { geometryGeoJson });
        assert.equal(area.status, 400, JSON.stringify(geometryGeoJson));
        const put = await json(app, "PUT", `/api/v1/spaces/${space.id}/geometry`, { geometryGeoJson });
        assert.equal(put.status, 400);
      }
      assert.equal((await json(app, "PUT", "/api/v1/spaces/missing/geometry", { geometryGeoJson: null })).status, 404);
      assert.equal((await json(app, "PUT", "/api/v1/properties/missing/geometry", { latitude: 1 })).status, 404);
      assert.equal((await json(app, "PUT", `/api/v1/properties/${property.id}/geometry`, { latitude: 120 })).status, 400);
    } finally {
      await app.close();
      db.close();
    }
  });
});
