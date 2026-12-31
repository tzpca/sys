import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyDraftHistory,
  holdingEntityFilterId,
  parseOverlayPlacement,
  pushDraft,
  redoDraft,
  reshapeDraftDecision,
  resolveAtlasSelection,
  undoDraft,
  unlocatedMapMessage,
} from "../../src/modules/atlas/atlas-ui.js";
import {
  bootstrapAdmin,
  createTestApp,
  json,
  seedPortfolio,
} from "./helpers.js";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function idem(cookie: string, key: string = crypto.randomUUID()) {
  return { cookie, "idempotency-key": key };
}

describe("QA Cycle 1 atlas UI helpers", () => {
  it("undoes and redoes drawn vertices without dropping points, and clears redo on a new vertex", () => {
    const p1 = { lat: 1, lng: 1 };
    const p2 = { lat: 2, lng: 2 };
    const p3 = { lat: 3, lng: 3 };
    const p4 = { lat: 4, lng: 4 };
    let history = emptyDraftHistory<typeof p1[]>([]);
    history = pushDraft(history, [p1]);
    history = pushDraft(history, [p1, p2]);
    history = pushDraft(history, [p1, p2, p3]);
    history = pushDraft(history, [p1, p2, p3, p4]);
    assert.equal(history.present.length, 4);
    history = undoDraft(history);
    assert.deepEqual(history.present, [p1, p2, p3]);
    history = redoDraft(history);
    assert.deepEqual(history.present, [p1, p2, p3, p4]);
    history = undoDraft(undoDraft(history));
    assert.deepEqual(history.present, [p1, p2]);
    history = redoDraft(redoDraft(history));
    assert.deepEqual(history.present, [p1, p2, p3, p4]);
    history = undoDraft(history);
    history = pushDraft(history, [p1, p2, p3, { lat: 9, lng: 9 }]);
    assert.equal(history.future.length, 0);
    assert.deepEqual(redoDraft(history).present, [p1, p2, p3, { lat: 9, lng: 9 }]);
  });

  it("preserves an unsaved drawn draft when switching to Reshape on a Point or unlocated record", () => {
    const draft = [
      { lat: 1, lng: 1 },
      { lat: 2, lng: 1 },
      { lat: 2, lng: 2 },
      { lat: 1, lng: 2 },
    ];
    const point = reshapeDraftDecision({ type: "Point", coordinates: [12.34, 56.78] }, draft);
    assert.equal(point.allowed, true);
    assert.equal(point.preserveDraft, true);
    const unlocated = reshapeDraftDecision(null, draft);
    assert.equal(unlocated.allowed, true);
    assert.equal(unlocated.preserveDraft, true);
    const emptyPoint = reshapeDraftDecision({ type: "Point", coordinates: [12.34, 56.78] }, []);
    assert.equal(emptyPoint.allowed, false);
    const multi = reshapeDraftDecision({
      type: "MultiPolygon",
      coordinates: [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]],
    }, draft);
    assert.equal(multi.allowed, false);
    assert.match(multi.reason ?? "", /MultiPolygon/);
  });

  it("opens preview for a shared select URL and reports the unlocated map message", () => {
    const located = resolveAtlasSelection({
      select: "space:ste-100",
      features: [{
        geometry: { type: "Polygon" },
        properties: { kind: "space", id: "ste-100", name: "Sample Suite", hasLocation: true },
      }],
    });
    assert.equal(located.openPreview, true);
    assert.equal(located.preview?.id, "ste-100");
    assert.equal(located.unlocatedMessage, null);

    const prairie = resolveAtlasSelection({
      select: "asset:prairie",
      features: [{
        geometry: null,
        properties: { kind: "asset", id: "prairie", name: "Prairie Sample Yard", hasLocation: false },
      }],
      unlocated: [{ id: "prairie", name: "Prairie Sample Yard" }],
    });
    assert.equal(prairie.openPreview, true);
    assert.equal(prairie.unlocatedMessage, "Prairie Sample Yard has no map location yet.");
    assert.equal(unlocatedMapMessage("Prairie Sample Yard"), "Prairie Sample Yard has no map location yet.");
  });

  it("builds floorplan overlay placement from south/west/north/east, rotation, and opacity", () => {
    const placement = parseOverlayPlacement({
      south: "56.779",
      west: "12.339",
      north: "56.781",
      east: "12.342",
      rotationDeg: "15",
      opacity: "0.6",
    });
    assert.deepEqual(placement.overlayBounds, { south: 56.779, west: 12.339, north: 56.781, east: 12.342 });
    assert.equal(placement.rotationDeg, 15);
    assert.equal(placement.opacity, 0.6);
    assert.equal(holdingEntityFilterId("entity-1"), "entity-1");
    assert.equal(holdingEntityFilterId(""), null);
  });
});

describe("QA Cycle 1 atlas API filters and floorplans", () => {
  it("filters Atlas rows by Holding Entity UUID and ignores a legal-name holdingEntityId", async () => {
    const ctx = await createTestApp();
    const { cookie } = await bootstrapAdmin(ctx.app);
    const seeded = await seedPortfolio(ctx.app, cookie);
    await json(ctx.app, "POST", "/api/v1/assets", {
      holdingEntityId: seeded.entityB.id,
      name: "Prairie Sample Yard",
      assetClass: "industrial",
    }, { cookie });
    const byId = await json(ctx.app, "GET", `/api/v1/atlas?holdingEntityId=${seeded.entityA.id}&limit=50`, undefined, { cookie });
    assert.equal(byId.status, 200);
    const names = byId.body.features.map((feature: { properties: { name?: string } }) => feature.properties.name);
    assert.equal(names.includes("Harbor Sample Campus"), true);
    assert.equal(names.includes("Prairie Sample Yard"), false);
    const byName = await json(ctx.app, "GET", "/api/v1/atlas?holdingEntityId=North%20Sample%20Holdings&limit=50", undefined, { cookie });
    assert.equal(byName.body.features.length, 0);
    const hierarchy = await json(ctx.app, "GET", `/api/v1/atlas/hierarchy?holdingEntityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(hierarchy.body.items.every((item: { asset: { name: string } }) => item.asset.name !== "Prairie Sample Yard"), true);
    await ctx.app.close();
    await ctx.db.close();
  });

  it("saves floorplan overlay placement and assigns an indoor Space", async () => {
    const ctx = await createTestApp();
    const { cookie } = await bootstrapAdmin(ctx.app);
    const seeded = await seedPortfolio(ctx.app, cookie);
    const created = await json(ctx.app, "POST", "/api/v1/floorplans", {
      assetId: seeded.assetA.id,
      spaceId: seeded.space.id,
      name: "Sample Plan",
      fileName: "plan.png",
      contentBase64: PNG_1X1,
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.spaceId, seeded.space.id);
    const overlay = await json(ctx.app, "POST", `/api/v1/floorplans/${created.body.id}/overlay`, {
      overlayBounds: { south: 56.779, west: 12.339, north: 56.781, east: 12.342 },
      rotationDeg: 15,
      opacity: 0.6,
      expectedVersions: { [created.body.id]: created.body.currentVersionNumber },
    }, idem(cookie));
    assert.equal(overlay.status, 200, JSON.stringify(overlay.body));
    const latest = overlay.body.versions[overlay.body.versions.length - 1];
    assert.deepEqual(latest.overlayBounds, { south: 56.779, west: 12.339, north: 56.781, east: 12.342 });
    assert.equal(latest.rotationDeg, 15);
    assert.equal(latest.opacity, 0.6);
    const assigned = await json(ctx.app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      floorplanId: created.body.id,
      expectedVersions: { [seeded.space.id]: 1 },
      reason: "Assign indoor floorplan",
    }, idem(cookie));
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    const space = await json(ctx.app, "GET", `/api/v1/spaces/${seeded.space.id}`, undefined, { cookie });
    assert.equal(space.body.floorplanId, created.body.id);
    await ctx.app.close();
    await ctx.db.close();
  });
});
