import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import { displayOccupancy } from "../../src/modules/atlas/rollups.js";
import { assetSummary, partySummary, spaceSummary } from "../../src/modules/dossiers/summaries.js";
import { searchRecords } from "../../src/modules/search/service.js";
import { createTestApp, json } from "./helpers.js";

async function bootstrap(app: Awaited<ReturnType<typeof createTestApp>>["app"]) {
  const boot = await json(app, "POST", "/api/v1/auth/bootstrap", {
    email: "admin@example.com",
    password: "DemoPass12ok",
    fullName: "Demo Admin",
  });
  assert.equal(boot.status, 200);
  const cookie = String(boot.headers["set-cookie"]).split(";")[0];
  return cookie;
}

const adminActor = {
  id: "actor",
  email: "admin@example.com",
  fullName: "Demo Admin",
  role: "owner_admin" as const,
  isActive: true,
  mfaEnabled: false,
  scopes: { holdingEntityIds: [] as string[], directHoldingEntityIds: [] as string[], portfolioIds: [] as string[] },
};

describe("AC-10 AC-13 AC-15 dossier summaries, occupancy rollup, and search", () => {
  it("rolls up occupancy and summaries without leaking scoped data or double counting", async () => {
    setClockForTests(() => new Date("2026-06-15T12:00:00Z"));
    const { app, db } = await createTestApp();
    const cookie = await bootstrap(app);
    const entity = await json(app, "POST", "/api/v1/entities", { legalName: "North Sample Holdings" }, { cookie });
    const other = await json(app, "POST", "/api/v1/entities", { legalName: "South Sample Holdings" }, { cookie });
    const asset = await json(app, "POST", "/api/v1/assets", {
      holdingEntityId: entity.body.id, name: "Harbor Sample Campus", address: "North Oakville, Ontario", assetClass: "mixed",
    }, { cookie });
    const hidden = await json(app, "POST", "/api/v1/assets", {
      holdingEntityId: other.body.id, name: "Hidden Yard", assetClass: "industrial",
    }, { cookie });
    const building = await json(app, "POST", "/api/v1/spaces", {
      assetId: asset.body.id, code: "BLDG-A", name: "Sample Building", spaceType: "commercial", areaSqFt: 4000, effectiveFrom: "2026-01-01", isExclusive: false,
    }, { cookie });
    const occupied = await json(app, "POST", "/api/v1/spaces", {
      assetId: asset.body.id, parentSpaceId: building.body.id, code: "STE-100", name: "Sample Suite", spaceType: "commercial", areaSqFt: 1200, effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie });
    const vacant = await json(app, "POST", "/api/v1/spaces", {
      assetId: asset.body.id, parentSpaceId: building.body.id, code: "STE-200", name: "Sample Suite 200", spaceType: "commercial", areaSqFt: 800, effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie });
    const retired = await json(app, "POST", "/api/v1/spaces", {
      assetId: asset.body.id, parentSpaceId: building.body.id, code: "OLD-1", name: "Retired Suite", spaceType: "storage", areaSqFt: 100, effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie });
    await db.run("UPDATE spaces SET status = 'retired', effective_to = '2026-06-01' WHERE id = ?", [retired.body.id]);
    const party = await json(app, "POST", "/api/v1/parties", {
      kind: "organization", displayName: "Example Occupant Co", roles: [{ role: "occupant", holdingEntityId: entity.body.id }],
    }, { cookie });
    const guarantor = await json(app, "POST", "/api/v1/parties", {
      kind: "person", displayName: "Example Guarantor", roles: [{ role: "guarantor", holdingEntityId: entity.body.id }],
    }, { cookie });
    const hiddenParty = await json(app, "POST", "/api/v1/parties", {
      kind: "organization", displayName: "Hidden South Party", roles: [{ role: "occupant", holdingEntityId: other.body.id }],
    }, { cookie });
    await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: entity.body.id,
      spaceIds: [occupied.body.id],
      parties: [{ partyId: party.body.id, role: "occupant" }, { partyId: guarantor.body.id, role: "guarantor" }],
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      baseRentCents: 150000,
      depositCents: 150000,
      activate: true,
    }, { cookie });
    await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: entity.body.id,
      spaceIds: [vacant.body.id],
      parties: [{ partyId: party.body.id, role: "occupant" }],
      startDate: "2026-08-01",
      endDate: "2026-12-31",
      baseRentCents: 90000,
      depositCents: 90000,
      activate: true,
    }, { cookie });

    const occupancy = await displayOccupancy(db, building.body.id, "2026-06-15");
    assert.equal(occupancy.occupancy, "partially_occupied");
    assert.match(String(occupancy.tenantSummary), /1 of 2 spaces occupied/);
    assert.equal(occupancy.tenantNames.includes("Example Occupant Co"), true);
    assert.equal(occupancy.tenantNames.includes("Example Guarantor"), false);

    const vacantLeaf = await displayOccupancy(db, vacant.body.id, "2026-06-15");
    assert.equal(vacantLeaf.occupancy, "vacant");
    const occupiedLeaf = await displayOccupancy(db, occupied.body.id, "2026-06-15");
    assert.equal(occupiedLeaf.occupancy, "occupied");

    const summary = await assetSummary(db, adminActor, asset.body.id);
    assert.equal(summary.spaceCount, 3);
    assert.equal(summary.agreements.current.length, 2);
    assert.equal(summary.tenants.some((item) => item.displayName === "Example Guarantor"), false);
    assert.equal(summary.monthlyRentByCurrency.CAD, 150000);
    const space = await spaceSummary(db, adminActor, building.body.id);
    assert.equal(space.agreements.current.some((item) => item.inSpace), true);

    const hiddenSummary = await json(app, "GET", `/api/v1/assets/${hidden.body.id}/summary`, undefined, { cookie });
    assert.equal(hiddenSummary.status, 200);

    const operator = await json(app, "POST", "/api/v1/admin/users", {
      email: "scoped@example.com", fullName: "Scoped Operator", role: "operator_manager", password: "DemoPass12ok",
    }, { cookie });
    await json(app, "PUT", `/api/v1/admin/users/${operator.body.id}/scopes`, { holdingEntityIds: [entity.body.id], portfolioIds: [] }, { cookie });
    const login = await json(app, "POST", "/api/v1/auth/login", { email: "scoped@example.com", password: "DemoPass12ok" });
    const scopedCookie = String(login.headers["set-cookie"]).split(";")[0];
    const scopedHiddenAsset = await json(app, "GET", `/api/v1/assets/${hidden.body.id}/summary`, undefined, { cookie: scopedCookie });
    assert.equal([403, 404].includes(scopedHiddenAsset.status), true);
    const scopedHiddenParty = await json(app, "GET", `/api/v1/parties/${hiddenParty.body.id}/summary`, undefined, { cookie: scopedCookie });
    assert.equal([403, 404].includes(scopedHiddenParty.status), true);
    const scopedParty = await partySummary(db, {
      ...adminActor,
      id: operator.body.id,
      email: "scoped@example.com",
      role: "operator_manager",
      scopes: { holdingEntityIds: [entity.body.id], directHoldingEntityIds: [entity.body.id], portfolioIds: [] },
    }, party.body.id);
    assert.equal(scopedParty.roles.every((role) => role.holdingEntityId === entity.body.id), true);

    const found = await searchRecords(db, adminActor, "STE-100");
    assert.equal(found.results[0]?.label.includes("STE-100"), true);
    const roleHit = await searchRecords(db, adminActor, "guarantor");
    assert.equal(roleHit.results.some((row) => row.kind === "party"), true);
    const retiredSearch = await searchRecords(db, adminActor, "OLD-1");
    assert.equal(retiredSearch.spaces.length, 0);
    const retiredIncluded = await searchRecords(db, adminActor, "OLD-1", true);
    assert.equal(retiredIncluded.spaces.some((row) => row.retired), true);
    setClockForTests(null);
    await app.close();
  });
});
