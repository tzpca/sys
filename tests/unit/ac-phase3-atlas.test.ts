import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";
import { migrate } from "../../src/db/migrate.js";
import { openSqlite } from "../../src/db/sqlite.js";
import { openApiYamlPath } from "../../src/paths.js";
import { publicAtlasConfig } from "../../src/modules/atlas/config.js";
import { setAtlasInjectedFailure } from "../../src/modules/atlas/split-merge.js";
import {
  ADMIN_PASSWORD,
  bootstrapAdmin,
  createTestApp,
  createUser,
  json,
  login,
  seedPortfolio,
} from "./helpers.js";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function rect(x: number, y: number, w: number, h: number) {
  return {
    type: "Polygon",
    coordinates: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]],
  };
}

function idem(cookie: string, key: string = crypto.randomUUID()) {
  return { cookie, "idempotency-key": key };
}

async function setup() {
  const ctx = await createTestApp();
  const { cookie } = await bootstrapAdmin(ctx.app);
  const seeded = await seedPortfolio(ctx.app, cookie);
  return { ...ctx, cookie, seeded };
}

describe("AC-1 Phase 3 migration and backfill", () => {
  it("applies 0003 idempotently, backfills versions and footprints, and leaves ledger rows unchanged", async () => {
    const db = openSqlite(":memory:");
    await migrate(db);
    const entityId = "entity-phase3";
    const assetId = "asset-phase3";
    const spaceId = "space-phase3";
    const agreementId = "agr-phase3";
    await db.run(
      `INSERT INTO holding_entities (id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at)
       VALUES (?, NULL, 'North Sample Holdings', '[]', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [entityId],
    );
    await db.run(
      `INSERT INTO assets (id, holding_entity_id, name, address, asset_class, currency, notes, status, created_at, updated_at)
       VALUES (?, ?, 'Harbor Sample Campus', 'Sample Campus North', 'mixed', 'CAD', NULL, 'active', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [assetId, entityId],
    );
    await db.run(
      `INSERT INTO spaces (id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status, effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at)
       VALUES (?, ?, NULL, 'STE-100', 'Sample Suite', 'commercial', 1200, 1, 'active', '2026-01-01', NULL, NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [spaceId, assetId],
    );
    await db.run(
      `INSERT INTO agreements (id, holding_entity_id, code, status, current_version_number, start_date, end_date, move_out_date, termination_reason, created_at, updated_at)
       VALUES (?, ?, 'AGR-BF', 'active', 1, '2026-01-01', NULL, NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [agreementId, entityId],
    );
    await db.run("INSERT INTO agreement_spaces (agreement_id, space_id) VALUES (?, ?)", [agreementId, spaceId]);
    await db.run("DELETE FROM schema_migrations WHERE id = '0003_v2_atlas.sql'");
    await db.exec("DROP TABLE IF EXISTS agreement_space_footprints");
    await db.exec("DROP TABLE IF EXISTS floorplan_versions");
    await db.exec("DROP TABLE IF EXISTS floorplans");
    await db.exec("DROP TABLE IF EXISTS space_lineage_continuity");
    await db.exec("DROP TABLE IF EXISTS space_lineage");
    await db.exec("DROP TABLE IF EXISTS space_operations");
    await db.exec("DROP TABLE IF EXISTS space_spatial_versions");
    await db.exec("DROP TABLE IF EXISTS asset_spatial_versions");
    const ran = await migrate(db);
    assert.deepEqual(ran, ["0003_v2_atlas.sql"]);
    const again = await migrate(db);
    assert.deepEqual(again, []);
    assert.equal(await db.foreignKeysEnabled(), true);
    const assetVersion = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM asset_spatial_versions WHERE asset_id = ?", [assetId]);
    const spaceVersion = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM space_spatial_versions WHERE space_id = ?", [spaceId]);
    const footprint = await db.get<{ backfilled: number }>(
      "SELECT backfilled FROM agreement_space_footprints WHERE agreement_id = ? AND space_id = ?",
      [agreementId, spaceId],
    );
    assert.equal(Number(assetVersion?.n ?? 0), 1);
    assert.equal(Number(spaceVersion?.n ?? 0), 1);
    assert.equal(Number(footprint?.backfilled ?? 0), 1);
    const journals = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries");
    assert.equal(Number(journals?.n ?? 0), 0);
    const kept = await db.get<{ code: string }>("SELECT code FROM spaces WHERE id = ?", [spaceId]);
    assert.equal(kept?.code, "STE-100");
    await db.close();
  });
});

describe("AC-2 geometry validation and spatial bypass protection", () => {
  it("accepts valid geometry and rejects invalid shapes, parent overflow, sibling overlap, and PATCH bypass", async () => {
    const { app, db, cookie, seeded } = await setup();
    const pin = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      boundary: rect(12.339, 56.779, 0.003, 0.002),
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    assert.equal(pin.status, 200, JSON.stringify(pin.body));

    const bad = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      geometry: { type: "Polygon", coordinates: [[[12.34, 56.78], [12.341, 56.78], [12.341, 56.781]]] },
      expectedVersions: { [seeded.space.id]: 1 },
    }, idem(cookie));
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "invalid_geometry");

    const outside = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      geometry: rect(12.35, 56.79, 0.001, 0.001),
      expectedVersions: { [seeded.space.id]: 1 },
    }, idem(cookie));
    assert.equal(outside.status, 400);
    assert.equal(outside.body.error.code, "geometry_outside_parent");

    const first = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      geometry: rect(12.3394, 56.7794, 0.0008, 0.0006),
      expectedVersions: { [seeded.space.id]: 1 },
    }, idem(cookie));
    assert.equal(first.status, 200, JSON.stringify(first.body));

    const sibling = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id,
        code: "STE-200",
        name: "Sibling Suite",
        spaceType: "commercial",
        effectiveFrom: "2026-01-01",
        isExclusive: true,
      }, { cookie })
    ).body;
    const overlap = await json(app, "POST", `/api/v1/spaces/${sibling.id}/geometry`, {
      geometry: rect(12.3395, 56.7795, 0.0008, 0.0006),
      expectedVersions: { [sibling.id]: 1 },
    }, idem(cookie));
    assert.equal(overlap.status, 400);
    assert.equal(overlap.body.error.code, "geometry_overlap_sibling");

    const stackedParent = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "FL-2", name: "Other Floor", spaceType: "commercial", effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const stacked = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, parentSpaceId: stackedParent.id, code: "STE-STACK", name: "Stacked", spaceType: "commercial",
        effectiveFrom: "2026-01-01", geometryGeoJson: rect(12.3394, 56.7794, 0.0008, 0.0006),
      }, { cookie })
    );
    assert.equal(stacked.status, 200, JSON.stringify(stacked.body));

    const patch = await json(app, "PATCH", `/api/v1/spaces/${seeded.space.id}`, { areaSqFt: 999 }, { cookie });
    assert.equal(patch.status, 409);
    assert.equal(patch.body.error.code, "use_spatial_endpoint");
    await app.close();
    await db.close();
  });
});

describe("AC-3 split and merge lineage", () => {
  it("splits and merges vacant siblings, conserves area, and rejects invalid merges atomically", async () => {
    const { app, db, cookie, seeded } = await setup();
    await json(app, "PATCH", `/api/v1/spaces/${seeded.space.id}`, { name: "Sample Suite" }, { cookie });
    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "VAC-1", name: "Vacant Hall", spaceType: "commercial",
        areaSqFt: 1000, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const split = await json(app, "POST", `/api/v1/spaces/${vacant.id}/split`, {
      successors: [
        { code: "VAC-1A", name: "Hall A", areaSqFt: 400 },
        { code: "VAC-1B", name: "Hall B", areaSqFt: 500 },
      ],
      commonAreaRemainderSqFt: 100,
      reason: "Leave a shared corridor",
      expectedVersions: { [vacant.id]: 1 },
    }, idem(cookie));
    assert.equal(split.status, 200, JSON.stringify(split.body));
    const retired = await json(app, "GET", `/api/v1/spaces/${vacant.id}`, undefined, { cookie });
    assert.equal(retired.body.status, "retired");
    assert.equal(retired.body.successors.length, 2);

    const unknown = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "UNK-1", name: "Unknown Area", spaceType: "storage", effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const preview = await json(app, "POST", `/api/v1/spaces/${unknown.id}/split/preview`, {
      successors: [{ code: "UNK-A", name: "A" }, { code: "UNK-B", name: "B" }],
    }, { cookie });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.warnings.includes("source_area_unknown"), true);

    const merge = await json(app, "POST", "/api/v1/spaces/merge", {
      sourceSpaceIds: split.body.successors.map((item: { id: string }) => item.id),
      successor: { code: "VAC-M", name: "Merged Hall", areaSqFt: 900 },
      expectedVersions: Object.fromEntries(split.body.successors.map((item: { id: string }) => [item.id, 1])),
      reason: "Recombine halls",
    }, idem(cookie));
    assert.equal(merge.status, 200, JSON.stringify(merge.body));

    const otherAsset = (
      await json(app, "POST", "/api/v1/assets", {
        holdingEntityId: seeded.entityA.id, name: "Other Sample Asset", assetClass: "commercial",
      }, { cookie })
    ).body;
    const foreign = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: otherAsset.id, code: "FOR-1", name: "Foreign", spaceType: "storage", areaSqFt: 10, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const cross = await json(app, "POST", "/api/v1/spaces/merge", {
      sourceSpaceIds: [merge.body.successor.id, foreign.id],
      successor: { code: "BAD-M", name: "Bad", areaSqFt: 910 },
      expectedVersions: { [merge.body.successor.id]: 1, [foreign.id]: 1 },
    }, idem(cookie));
    assert.equal(cross.status >= 400, true);
    const still = await json(app, "GET", `/api/v1/spaces/${merge.body.successor.id}`, undefined, { cookie });
    assert.equal(still.body.status, "active");
    await app.close();
    await db.close();
  });
});

describe("AC-4 as-of layout and footprints", () => {
  it("returns earlier and later layouts around a split and keeps agreement footprints", async () => {
    const { app, db, cookie, seeded } = await setup();
    const created = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01",
      baseRentCents: 100000,
      depositCents: 0,
    }, { cookie });
    assert.equal(created.status, 200);
    const footprints = await json(app, "GET", `/api/v1/agreements/${created.body.id}/footprints`, undefined, { cookie });
    assert.equal(footprints.status, 200);
    assert.equal(footprints.body.items.length, 1);

    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "ASOF-1", name: "As Of Space", spaceType: "land", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const today = new Date().toISOString().slice(0, 10);
    const before = await json(app, "GET", `/api/v1/atlas/hierarchy?asOf=2026-01-02&assetId=${seeded.assetA.id}`, undefined, { cookie });
    assert.equal(before.body.items[0].spaces.some((space: { id: string }) => space.id === vacant.id), true);
    const split = await json(app, "POST", `/api/v1/spaces/${vacant.id}/split`, {
      successors: [{ code: "ASOF-A", name: "A", areaSqFt: 100 }, { code: "ASOF-B", name: "B", areaSqFt: 100 }],
      expectedVersions: { [vacant.id]: 1 },
      reason: "Split for as-of test",
    }, idem(cookie));
    assert.equal(split.status, 200, JSON.stringify(split.body));
    const after = await json(app, "GET", `/api/v1/atlas/hierarchy?asOf=${today}&assetId=${seeded.assetA.id}`, undefined, { cookie });
    assert.equal(after.body.items[0].spaces.some((space: { id: string }) => space.id === vacant.id), false);
    assert.equal(after.body.items[0].spaces.some((space: { code: string }) => space.code === "ASOF-A"), true);
    const retired = await json(app, "GET", `/api/v1/spaces/${vacant.id}`, undefined, { cookie });
    assert.equal(retired.status, 200);

    const backdated = await json(app, "POST", `/api/v1/spaces/${split.body.successors[0].id}/geometry`, {
      geometry: rect(1, 1, 0.001, 0.001),
      expectedVersions: { [split.body.successors[0].id]: 1 },
      effectiveDate: "2020-01-01",
    }, idem(cookie));
    assert.equal(backdated.body.error.code, "effective_date_backdated");
    const future = await json(app, "POST", `/api/v1/spaces/${split.body.successors[0].id}/geometry`, {
      geometry: rect(1, 1, 0.001, 0.001),
      expectedVersions: { [split.body.successors[0].id]: 1 },
      effectiveDate: "2099-01-01",
    }, idem(cookie));
    assert.equal(future.body.error.code, "effective_date_future");
    await app.close();
    await db.close();
  });
});

describe("AC-5 occupancy continuity and double leasing", () => {
  it("blocks occupied splits by default and continues occupancy when allowed", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      baseRentCents: 100000,
      depositCents: 0,
      activate: true,
    }, { cookie });
    assert.equal(agreement.status, 200, JSON.stringify(agreement.body));
    const blocked = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/split`, {
      successors: [{ code: "STE-A", name: "A", areaSqFt: 600 }, { code: "STE-B", name: "B", areaSqFt: 600 }],
      expectedVersions: { [seeded.space.id]: 1 },
      reason: "Attempt occupied split",
    }, idem(cookie));
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "occupancy_conflict");

    const continued = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/split`, {
      successors: [{ code: "STE-A", name: "A", areaSqFt: 600 }, { code: "STE-B", name: "B", areaSqFt: 600 }],
      expectedVersions: { [seeded.space.id]: 1 },
      occupancyResolution: "continue",
      reason: "Continue occupancy across successors",
    }, idem(cookie));
    assert.equal(continued.status, 200, JSON.stringify(continued.body));
    const successorId = continued.body.successors[0].id;
    const today = new Date().toISOString().slice(0, 10);
    const lease = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [successorId],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: today,
      endDate: "2027-12-31",
      baseRentCents: 90000,
      depositCents: 0,
      activate: true,
    }, { cookie });
    assert.equal(lease.status, 409);

    const retiredLease = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-06-01",
      baseRentCents: 90000,
      depositCents: 0,
    }, { cookie });
    assert.equal(retiredLease.status, 409);
    assert.equal(retiredLease.body.error.code, "space_retired");
    await app.close();
    await db.close();
  });
});

describe("AC-6 ledger integrity and derived totals", () => {
  it("leaves agreements unchanged after split and excludes retired spaces from current rent roll", async () => {
    const { app, db, cookie, seeded } = await setup();
    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "LED-1", name: "Ledger Space", spaceType: "storage", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const before = await db.all("SELECT * FROM agreements");
    const split = await json(app, "POST", `/api/v1/spaces/${vacant.id}/split`, {
      successors: [{ code: "LED-A", name: "A", areaSqFt: 100 }, { code: "LED-B", name: "B", areaSqFt: 100 }],
      expectedVersions: { [vacant.id]: 1 },
      reason: "Ledger integrity split",
    }, idem(cookie));
    assert.equal(split.status, 200, JSON.stringify(split.body));
    const after = await db.all("SELECT * FROM agreements");
    assert.deepEqual(after, before);
    const rent = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    assert.equal(rent.body.items.some((row: { spaceId: string }) => row.spaceId === vacant.id), false);
    const history = await json(app, "GET", `/api/v1/spaces/${vacant.id}/financial-history`, undefined, { cookie });
    assert.equal(history.status, 200);
    const ids = history.body.journalLines.map((row: { id: string }) => row.id);
    assert.equal(ids.length, new Set(ids).size);
    await app.close();
    await db.close();
  });
});

describe("AC-7 atlas filters locate and hierarchy", () => {
  it("filters atlas results, lists unlocated assets, and locates related records", async () => {
    const { app, db, cookie, seeded } = await setup();
    await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    const atlas = await json(app, "GET", `/api/v1/atlas?holdingEntityId=${seeded.entityA.id}&limit=50`, undefined, { cookie });
    assert.equal(atlas.status, 200);
    assert.equal(Array.isArray(atlas.body.features), true);
    assert.equal(atlas.body.unlocated.some((item: { name: string }) => item.name === "Harbor Sample Campus"), false);
    const search = await json(app, "GET", "/api/v1/atlas?q=Sample%20Suite&limit=50", undefined, { cookie });
    assert.equal(search.body.features.some((feature: { properties: { code?: string } }) => feature.properties.code === "STE-100"), true);
    const hierarchy = await json(app, "GET", "/api/v1/atlas/hierarchy", undefined, { cookie });
    assert.equal(hierarchy.body.items.length >= 1, true);
    const locate = await json(app, "GET", `/api/v1/atlas/locate?type=space&id=${seeded.space.id}`, undefined, { cookie });
    assert.equal(locate.status, 200);
    const partyLocate = await json(app, "GET", `/api/v1/atlas/locate?type=party&id=${seeded.party.id}`, undefined, { cookie });
    assert.equal(partyLocate.status, 200);
    await app.close();
    await db.close();
  });
});

describe("AC-8 OpenAPI contract and previews", () => {
  it("documents Phase 3 routes, rejects unknown fields, and keeps previews read-only", async () => {
    const yaml = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as { openapi: string; paths: Record<string, unknown> };
    assert.equal(yaml.openapi, "3.1.0");
    await SwaggerParser.validate(openApiYamlPath());
    for (const path of ["/atlas", "/atlas/config", "/atlas/hierarchy", "/atlas/locate", "/spaces/merge", "/floorplans"]) {
      assert.ok(yaml.paths[path], path);
    }
    const schema = readFileSync(new URL("../../../web/src/api/schema.d.ts", import.meta.url), "utf8");
    assert.match(schema, /\/atlas/);
    const { app, db, cookie, seeded } = await setup();
    const unknown = await json(app, "GET", "/api/v1/atlas?nope=1", undefined, { cookie });
    assert.equal(unknown.status, 400);
    const before = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM space_spatial_versions");
    const preview = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location/preview`, {
      pin: { type: "Point", coordinates: [12.3, 56.7] },
    }, { cookie });
    assert.equal(preview.status, 200);
    const after = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM space_spatial_versions");
    const assetAfter = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM asset_spatial_versions WHERE asset_id = ?", [seeded.assetA.id]);
    assert.equal(Number(assetAfter?.n ?? 0), 1);
    assert.equal(Number(before?.n ?? 0), Number(after?.n ?? 0));
    await app.close();
    await db.close();
  });
});

describe("AC-9 idempotency stale versions and rollback", () => {
  it("requires idempotency keys, rejects stale versions, and rolls back injected failures", async () => {
    const { app, db, cookie, seeded } = await setup();
    const missing = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, { cookie });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "idempotency_key_required");
    const key = "atlas-key-1";
    const first = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie, key));
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const retry = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie, key));
    assert.equal(retry.status, 200);
    const reused = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.35, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 2 },
    }, idem(cookie, key));
    assert.equal(reused.status, 409);
    const stale = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.36, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "stale_version");

    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "RB-1", name: "Rollback", spaceType: "storage", areaSqFt: 50, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    setAtlasInjectedFailure("after-retire");
    const failed = await json(app, "POST", `/api/v1/spaces/${vacant.id}/split`, {
      successors: [{ code: "RB-A", name: "A", areaSqFt: 25 }, { code: "RB-B", name: "B", areaSqFt: 25 }],
      expectedVersions: { [vacant.id]: 1 },
      reason: "Injected failure",
    }, idem(cookie));
    setAtlasInjectedFailure(null);
    assert.equal(failed.status, 500);
    const restored = await json(app, "GET", `/api/v1/spaces/${vacant.id}`, undefined, { cookie });
    assert.equal(restored.body.status, "active");
    await app.close();
    await db.close();
  });
});

describe("AC-10 RBAC scoping and floorplan images", () => {
  it("enforces roles on Phase 3 routes and hides out-of-scope floorplans", async () => {
    const { app, db, cookie, seeded } = await setup();
    await createUser(app, cookie, { email: "operator.demo@example.com", fullName: "Operator", role: "operator_manager" });
    await createUser(app, cookie, { email: "accountant.demo@example.com", fullName: "Accountant", role: "accountant_bookkeeper" });
    await createUser(app, cookie, { email: "viewer.demo@example.com", fullName: "Viewer", role: "viewer" });
    await createUser(app, cookie, { email: "partner.demo@example.com", fullName: "Partner", role: "partner_portal" });
    await createUser(app, cookie, { email: "occupant.portal@example.com", fullName: "Occupant", role: "occupant_portal" });
    const users = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie })).body.items;
    const operatorUser = users.find((item: { email: string }) => item.email === "operator.demo@example.com");
    const viewerUser = users.find((item: { email: string }) => item.email === "viewer.demo@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${operatorUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] }, { cookie });
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] }, { cookie });

    const unauth = await json(app, "GET", "/api/v1/atlas");
    assert.equal(unauth.status, 401);
    const viewer = await login(app, "viewer.demo@example.com");
    const accountant = await login(app, "accountant.demo@example.com");
    const partner = await login(app, "partner.demo@example.com");
    const occupant = await login(app, "occupant.portal@example.com");
    assert.equal((await json(app, "GET", "/api/v1/atlas", undefined, { cookie: viewer.cookie })).status, 200);
    assert.equal((await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location/preview`, { pin: { type: "Point", coordinates: [1, 1] } }, { cookie: viewer.cookie })).status, 403);
    assert.equal((await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location/preview`, { pin: { type: "Point", coordinates: [1, 1] } }, { cookie: accountant.cookie })).status, 403);
    assert.equal((await json(app, "GET", "/api/v1/atlas", undefined, { cookie: partner.cookie })).status, 403);
    assert.equal((await json(app, "GET", "/api/v1/atlas/config", undefined, { cookie: occupant.cookie })).status, 403);

    const created = await json(app, "POST", "/api/v1/floorplans", {
      assetId: seeded.assetA.id, name: "Sample Plan", fileName: "plan.png", contentBase64: PNG_1X1,
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const versionId = created.body.versions[0].id;
    const image = await app.inject({
      method: "GET",
      url: `/api/v1/floorplans/${created.body.id}/versions/${versionId}/image`,
      headers: { cookie },
    });
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.equal(image.headers["x-content-type-options"], "nosniff");
    assert.match(String(image.headers["content-security-policy"]), /sandbox/);
    assert.equal(image.headers["cache-control"], "private, no-store");
    const svg = await json(app, "POST", "/api/v1/floorplans", {
      assetId: seeded.assetA.id, name: "Bad", fileName: "plan.png", contentBase64: Buffer.from("<svg></svg>").toString("base64"),
      expectedVersions: { [seeded.assetA.id]: 1 },
    }, idem(cookie));
    assert.equal(svg.body.error.code, "unsupported_floorplan_type");

    const operator = await login(app, "operator.demo@example.com");
    const hidden = await json(app, "GET", `/api/v1/atlas?holdingEntityId=${seeded.entityB.id}`, undefined, { cookie: operator.cookie });
    assert.equal(hidden.body.features.length, 0);
    await app.close();
    await db.close();
  });
});

describe("AC-11 spatial audit events", () => {
  it("writes asset audit events for committed changes and skips previews", async () => {
    const { app, db, cookie, seeded } = await setup();
    const before = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'asset.location.update'");
    await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location/preview`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
    }, { cookie });
    const mid = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'asset.location.update'");
    assert.equal(Number(mid?.n ?? 0), Number(before?.n ?? 0));
    const saved = await json(app, "POST", `/api/v1/assets/${seeded.assetA.id}/location`, {
      pin: { type: "Point", coordinates: [12.34, 56.78] },
      expectedVersions: { [seeded.assetA.id]: 1 },
      reason: "Audit location",
    }, idem(cookie, "audit-loc"));
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const event = await db.get<Record<string, unknown>>(
      "SELECT * FROM audit_events WHERE action = 'asset.location.update' ORDER BY occurred_at DESC LIMIT 1",
    );
    assert.equal(event?.category, "asset");
    assert.equal(event?.holding_entity_id, seeded.entityA.id);
    assert.ok(event?.correlation_id);
    await app.close();
    await db.close();
  });
});

describe("AC-12 atlas tile configuration", () => {
  it("returns default OSM and Esri layers, honors overrides, and exposes no secrets", async () => {
    const defaults = publicAtlasConfig();
    assert.match(defaults.street.tileUrl, /tile.openstreetmap.org/);
    assert.match(defaults.satellite.tileUrl, /arcgisonline.com/);
    assert.equal(defaults.street.enabled, true);
    assert.equal(JSON.stringify(defaults).includes("secret"), false);
    process.env.SYS_ATLAS_STREET_TILE_URL = "https://tiles.example.com/{z}/{x}/{y}.png";
    process.env.SYS_ATLAS_SATELLITE_ENABLED = "0";
    process.env.SYS_ATLAS_STREET_MAX_ZOOM = "nope";
    const custom = publicAtlasConfig();
    assert.equal(custom.street.tileUrl, "https://tiles.example.com/{z}/{x}/{y}.png");
    assert.equal(custom.satellite.enabled, false);
    assert.equal(custom.street.maxZoom, 19);
    delete process.env.SYS_ATLAS_STREET_TILE_URL;
    delete process.env.SYS_ATLAS_SATELLITE_ENABLED;
    delete process.env.SYS_ATLAS_STREET_MAX_ZOOM;
    const { app, db, cookie } = await setup();
    const served = await json(app, "GET", "/api/v1/atlas/config", undefined, { cookie });
    assert.equal(served.status, 200);
    assert.equal(served.body.street.enabled, true);
    await app.close();
    await db.close();
  });
});

describe("Cycle 1 review fixes", () => {
  it("hides out-of-scope merge sources, rejects foreign floorplans and duplicate merge IDs, and allows continuing amendments", async () => {
    const { app, db, cookie, seeded } = await setup();
    await createUser(app, cookie, { email: "operator.demo@example.com", fullName: "Operator", role: "operator_manager" });
    const users = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie })).body.items;
    const operatorUser = users.find((item: { email: string }) => item.email === "operator.demo@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${operatorUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] }, { cookie });
    const operator = await login(app, "operator.demo@example.com");

    const assetB = (
      await json(app, "POST", "/api/v1/assets", { holdingEntityId: seeded.entityB.id, name: "South Sample Asset", assetClass: "industrial" }, { cookie })
    ).body;
    const hidden = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: assetB.id, code: "HID-1", name: "Hidden Space", spaceType: "storage", areaSqFt: 10, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const leak = await json(app, "POST", "/api/v1/spaces/merge/preview", {
      sourceSpaceIds: [seeded.space.id, hidden.id],
      successor: { code: "MRG-X", name: "Nope" },
    }, { cookie: operator.cookie });
    assert.equal(leak.status, 404);
    assert.equal(JSON.stringify(leak.body).includes("Hidden Space"), false);

    const foreignPlan = await json(app, "POST", "/api/v1/floorplans", {
      assetId: assetB.id, name: "South Plan", fileName: "plan.png", contentBase64: PNG_1X1,
      expectedVersions: { [assetB.id]: 1 },
    }, idem(cookie));
    assert.equal(foreignPlan.status, 200, JSON.stringify(foreignPlan.body));
    const foreignGeom = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/geometry`, {
      floorplanId: foreignPlan.body.id,
      expectedVersions: { [seeded.space.id]: 1 },
    }, idem(cookie));
    assert.equal(foreignGeom.status, 404);

    const dup = await json(app, "POST", "/api/v1/spaces/merge/preview", {
      sourceSpaceIds: [seeded.space.id, seeded.space.id],
      successor: { code: "MRG-D", name: "Dup" },
    }, { cookie });
    assert.equal(dup.status, 400);

    const agreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      baseRentCents: 100000,
      depositCents: 0,
      activate: true,
    }, { cookie });
    assert.equal(agreement.status, 200, JSON.stringify(agreement.body));
    const split = await json(app, "POST", `/api/v1/spaces/${seeded.space.id}/split`, {
      successors: [{ code: "STE-CA", name: "A", areaSqFt: null }, { code: "STE-CB", name: "B", areaSqFt: null }],
      expectedVersions: { [seeded.space.id]: 1 },
      occupancyResolution: "continue",
      reason: "Continue occupancy",
    }, idem(cookie));
    assert.equal(split.status, 200, JSON.stringify(split.body));
    const amended = await json(app, "POST", `/api/v1/agreements/${agreement.body.id}/amend`, {
      effectiveDate: "2026-06-01",
      changeType: "amendment",
      reason: "Continue after split",
      notes: "Continuing occupancy",
    }, { cookie });
    assert.equal(amended.status, 200, JSON.stringify(amended.body));
    const blockedNew = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-06-01",
      baseRentCents: 100000,
      depositCents: 0,
    }, { cookie });
    assert.equal(blockedNew.status, 409);
    await app.close();
    await db.close();
  });
});

void ADMIN_PASSWORD;
