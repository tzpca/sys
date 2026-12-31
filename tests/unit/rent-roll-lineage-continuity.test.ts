import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";
import { setClockForTests } from "../../src/clock.js";
import { openApiYamlPath } from "../../src/paths.js";
import {
  bootstrapAdmin,
  createTestApp,
  createUser,
  json,
  login,
  seedPortfolio,
} from "./helpers.js";
import { accountByKey, createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

const CLOCK = "2026-06-15T12:00:00Z";
const TODAY = "2026-06-15";
const BEFORE = "2026-06-14";

function idem(cookie: string) {
  return idemHeaders(cookie);
}

async function setup(clock = CLOCK) {
  setClockForTests(() => new Date(clock));
  const ctx = await createTestApp();
  const { cookie } = await bootstrapAdmin(ctx.app);
  const seeded = await seedPortfolio(ctx.app, cookie);
  await setupLedger(ctx.app, cookie, seeded.entityA.id, "2026-01-01");
  for (const [startDate, endDate] of [
    ["2026-02-01", "2026-02-28"],
    ["2026-03-01", "2026-03-31"],
    ["2026-04-01", "2026-04-30"],
    ["2026-05-01", "2026-05-31"],
    ["2026-06-01", "2026-06-30"],
  ]) {
    const period = await json(ctx.app, "POST", "/api/v1/ledger/periods", {
      holdingEntityId: seeded.entityA.id, startDate, endDate,
    }, idem(cookie));
    assert.equal(period.status, 200, JSON.stringify(period.body));
  }
  return { ...ctx, cookie, seeded };
}

async function close(app: { close: () => Promise<unknown> }, db: { close: () => Promise<unknown> }) {
  setClockForTests(null);
  await app.close();
  await db.close();
}

async function spaceVersion(app: Awaited<ReturnType<typeof createTestApp>>["app"], cookie: string, spaceId: string) {
  const space = await json(app, "GET", `/api/v1/spaces/${spaceId}`, undefined, { cookie });
  return Number(space.body.spatialVersion ?? 1);
}

async function splitContinue(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  cookie: string,
  spaceId: string,
  codes: [string, string],
) {
  const space = await json(app, "GET", `/api/v1/spaces/${spaceId}`, undefined, { cookie });
  const version = Number(space.body.spatialVersion ?? 1);
  const area = space.body.areaSqFt == null ? null : Number(space.body.areaSqFt);
  const firstArea = area == null ? 600 : Math.floor(area / 2);
  const secondArea = area == null ? 600 : area - firstArea;
  const split = await json(app, "POST", `/api/v1/spaces/${spaceId}/split`, {
    successors: [
      { code: codes[0], name: codes[0], areaSqFt: firstArea },
      { code: codes[1], name: codes[1], areaSqFt: secondArea },
    ],
    expectedVersions: { [spaceId]: version },
    occupancyResolution: "continue",
    reason: "Continue occupancy across successors",
  }, idem(cookie));
  assert.equal(split.status, 200, JSON.stringify(split.body));
  return split.body.successors as Array<{ id: string; code: string }>;
}

async function mergeContinue(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  cookie: string,
  sourceIds: string[],
  code: string,
  areaSqFt: number,
) {
  const expectedVersions: Record<string, number> = {};
  for (const id of sourceIds) {
    expectedVersions[id] = await spaceVersion(app, cookie, id);
  }
  const merged = await json(app, "POST", "/api/v1/spaces/merge", {
    sourceSpaceIds: sourceIds,
    successor: { code, name: code, areaSqFt },
    expectedVersions,
    occupancyResolution: "continue",
    reason: "Continue occupancy onto merged successor",
  }, idem(cookie));
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  return merged.body.successor as { id: string; code: string };
}

async function postChargeAndPayment(
  app: Awaited<ReturnType<typeof createTestApp>>["app"],
  cookie: string,
  agreementId: string,
  partyId: string,
) {
  const charge = await json(app, "POST", "/api/v1/ledger/charges", {
    agreementId, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
  }, idem(cookie));
  assert.equal(charge.status, 200, JSON.stringify(charge.body));
  const payment = await json(app, "POST", "/api/v1/ledger/payments", {
    partyId, agreementId, amountCents: 40000, paymentDate: "2026-01-10", method: "cheque", reference: "CHK-CONT",
    allocations: [{ chargeId: charge.body.id, amountCents: 40000 }],
  }, idem(cookie));
  assert.equal(payment.status, 200, JSON.stringify(payment.body));
  const deposit = await json(app, "POST", "/api/v1/ledger/deposits/receipts", {
    agreementId, amountCents: 50000, receiptDate: "2026-01-02",
  }, idem(cookie));
  assert.equal(deposit.status, 200, JSON.stringify(deposit.body));
  return { charge: charge.body, payment: payment.body };
}

function moneyOf(row: Record<string, unknown>) {
  return {
    agreementId: row.agreementId,
    agreementCode: row.agreementCode,
    startDate: row.startDate,
    endDate: row.endDate,
    currency: row.currency,
    baseRentCents: row.baseRentCents,
    depositCents: row.depositCents,
    chargedCents: row.chargedCents,
    paidCents: row.paidCents,
    outstandingCents: row.outstandingCents,
    overdueCents: row.overdueCents,
    depositHeldCents: row.depositHeldCents,
    parties: row.parties,
  };
}

async function snapshotHistory(db: Awaited<ReturnType<typeof createTestApp>>["db"]) {
  return {
    agreementSpaces: await db.all<{ agreement_id: string; space_id: string }>("SELECT * FROM agreement_spaces ORDER BY agreement_id, space_id"),
    footprints: await db.all("SELECT * FROM agreement_space_footprints ORDER BY agreement_id, space_id"),
    continuity: await db.all("SELECT * FROM space_lineage_continuity ORDER BY operation_id, agreement_id, successor_space_id"),
    charges: await db.all<{ space_id: string }>("SELECT * FROM charges ORDER BY id"),
    entries: await db.all("SELECT * FROM journal_entries ORDER BY id"),
    lines: await db.all("SELECT * FROM journal_lines ORDER BY id"),
  };
}

describe("AC-1 split continues rent roll agreement amounts", () => {
  it("shows the same agreement and finances on both split children", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    assert.equal(agreement.code, "AGR-0001");
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const before = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=${TODAY}`, undefined, { cookie });
    const original = before.body.items.find((row: { spaceId: string }) => row.spaceId === seeded.space.id);
    assert.ok(original);
    assert.equal(original.agreementCode, "AGR-0001");
    assert.equal(original.baseRentCents, 100000);
    assert.equal(original.occupancy === "occupied" || original.occupancy === "notice", true);
    const successors = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const after = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=${TODAY}`, undefined, { cookie });
    for (const successor of successors) {
      const row = after.body.items.find((item: { spaceId: string }) => item.spaceId === successor.id);
      assert.ok(row, successor.code);
      assert.equal(row.occupancy === "occupied" || row.occupancy === "notice", true);
      assert.deepEqual(moneyOf(row), moneyOf(original));
      assert.equal(row.continuedFromLineage, true);
    }
    await close(app, db);
  });
});

describe("AC-2 merge and repeated split merge keep current successors linked", () => {
  it("carries agreements through merge, leased-plus-vacant merge, sequences, and non-exclusive totals", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const children = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const merged = await mergeContinue(app, cookie, children.map((item) => item.id), "STE-M", 1200);
    const mergedRoll = await json(app, "GET", `/api/v1/rent-roll?assetId=${seeded.assetA.id}&limit=50`, undefined, { cookie });
    const mergedRow = mergedRoll.body.items.find((row: { spaceId: string }) => row.spaceId === merged.id);
    assert.equal(mergedRow.agreementId, agreement.id);
    assert.equal(mergedRow.baseRentCents, 100000);
    assert.equal(mergedRow.chargedCents, 100000);

    const leased = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "LEA-1", name: "Leased", spaceType: "commercial", areaSqFt: 400, effectiveFrom: "2026-01-01", isExclusive: true,
      }, { cookie })
    ).body;
    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "VAC-1", name: "Vacant", spaceType: "commercial", areaSqFt: 400, effectiveFrom: "2026-01-01", isExclusive: true,
      }, { cookie })
    ).body;
    const leasedAgreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [leased.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 80000, depositCents: 10000, activate: true,
    }, { cookie });
    const combined = await mergeContinue(app, cookie, [leased.id, vacant.id], "LEA-M", 800);
    const combinedRoll = await json(app, "GET", `/api/v1/rent-roll?limit=200`, undefined, { cookie });
    const combinedRow = combinedRoll.body.items.find((row: { spaceId: string }) => row.spaceId === combined.id);
    assert.equal(combinedRow.agreementId, leasedAgreement.body.id);

    setClockForTests(() => new Date("2026-06-16T12:00:00Z"));
    const splitAgain = await splitContinue(app, cookie, merged.id, ["STE-C", "STE-D"]);
    setClockForTests(() => new Date("2026-06-17T12:00:00Z"));
    const mergeAgain = await mergeContinue(app, cookie, splitAgain.map((item) => item.id), "STE-N", 1200);
    const sequence = await json(app, "GET", "/api/v1/rent-roll?limit=200&asOf=2026-06-17", undefined, { cookie });
    const current = sequence.body.items.filter((row: { agreementId: string }) => row.agreementId === agreement.id);
    assert.equal(current.length, 1);
    assert.equal(current[0].spaceId, mergeAgain.id);

    setClockForTests(() => new Date(CLOCK));
    const sameDaySpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "DAY-1", name: "Same Day", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const sameDayAgreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [sameDaySpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 70000, depositCents: 0, activate: true,
    }, { cookie });
    const dayKids = await splitContinue(app, cookie, sameDaySpace.id, ["DAY-A", "DAY-B"]);
    const dayMerge = await mergeContinue(app, cookie, dayKids.map((item) => item.id), "DAY-M", 200);
    const daySplit = await splitContinue(app, cookie, dayMerge.id, ["DAY-C", "DAY-D"]);
    const dayFinal = await mergeContinue(app, cookie, daySplit.map((item) => item.id), "DAY-N", 200);
    const dayRoll = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    const dayRows = dayRoll.body.items.filter((row: { agreementId: string }) => row.agreementId === sameDayAgreement.body.id);
    assert.equal(dayRows.length, 1);
    assert.equal(dayRows[0].spaceId, dayFinal.id);

    const nxA = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "NX-1", name: "Nonexclusive A", spaceType: "parking", areaSqFt: 100, effectiveFrom: "2026-01-01", isExclusive: false,
      }, { cookie })
    ).body;
    const nxB = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "NX-2", name: "Nonexclusive B", spaceType: "parking", areaSqFt: 100, effectiveFrom: "2026-01-01", isExclusive: false,
      }, { cookie })
    ).body;
    const partyB = (
      await json(app, "POST", "/api/v1/parties", {
        kind: "organization", displayName: "Example Occupant Two", roles: [{ role: "occupant", holdingEntityId: seeded.entityA.id }],
      }, { cookie })
    ).body;
    const agrA = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [nxA.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 11000, depositCents: 1000, activate: true,
    }, { cookie });
    const agrB = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [nxB.id], parties: [{ partyId: partyB.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 22000, depositCents: 2000, activate: true,
    }, { cookie });
    const nxMerge = await mergeContinue(app, cookie, [nxA.id, nxB.id], "NX-M", 200);
    const nxDossier = await json(app, "GET", `/api/v1/spaces/${nxMerge.id}/summary`, undefined, { cookie });
    const nxIds = [...nxDossier.body.agreements.current, ...nxDossier.body.agreements.historical].map((row: { id: string }) => row.id);
    assert.equal(nxIds.includes(agrA.body.id), true);
    assert.equal(nxIds.includes(agrB.body.id), true);
    const nxRoll = await json(app, "GET", `/api/v1/rent-roll?assetId=${seeded.assetA.id}&limit=200`, undefined, { cookie });
    assert.equal(nxRoll.body.totalsByCurrency.CAD.baseRentCents >= 11000 + 22000, true);
    await close(app, db);
  });
});

describe("AC-3 totals count each agreement once", () => {
  it("deduplicates rent roll and dossier totals across pages, filters, currencies, and entities", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const otherSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "STE-200", name: "Second Suite", spaceType: "commercial", areaSqFt: 500, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const multi = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [otherSpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 30000, depositCents: 3000, activate: true,
    }, { cookie });
    await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const page1 = await json(app, "GET", `/api/v1/rent-roll?assetId=${seeded.assetA.id}&limit=1&offset=0`, undefined, { cookie });
    const page2 = await json(app, "GET", `/api/v1/rent-roll?assetId=${seeded.assetA.id}&limit=1&offset=1`, undefined, { cookie });
    const past = await json(app, "GET", `/api/v1/rent-roll?assetId=${seeded.assetA.id}&limit=1&offset=999`, undefined, { cookie });
    assert.deepEqual(page1.body.totalsByCurrency, page2.body.totalsByCurrency);
    assert.deepEqual(page1.body.totalsByCurrency, past.body.totalsByCurrency);
    assert.equal(page1.body.totalsByCurrency.CAD.baseRentCents, 130000);
    const filtered = await json(app, "GET", `/api/v1/rent-roll?partyId=${seeded.party.id}&limit=1`, undefined, { cookie });
    assert.equal(filtered.body.totalsByCurrency.CAD.baseRentCents, 130000);

    const usdSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "USD-1", name: "USD Suite", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [usdSpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 5000, depositCents: 500, currency: "USD", activate: true,
    }, { cookie });
    const assetB = (
      await json(app, "POST", "/api/v1/assets", {
        holdingEntityId: seeded.entityB.id, name: "South Sample Yard", assetClass: "industrial",
      }, { cookie })
    ).body;
    const spaceB = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: assetB.id, code: "S-1", name: "South Space", spaceType: "industrial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const southLedger = await setupLedger(app, cookie, seeded.entityB.id, "2026-01-01");
    assert.equal(southLedger.status, 200, JSON.stringify(southLedger.body));
    const southParty = (
      await json(app, "POST", "/api/v1/parties", {
        kind: "organization", displayName: "Example South Occupant", roles: [{ role: "occupant", holdingEntityId: seeded.entityB.id }],
      }, { cookie })
    ).body;
    const southAgreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityB.id, spaceIds: [spaceB.id], parties: [{ partyId: southParty.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 9000, depositCents: 900, activate: true,
    }, { cookie });
    assert.equal(southAgreement.status, 200, JSON.stringify(southAgreement.body));
    const all = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    assert.equal(all.body.totalsByCurrency.CAD.baseRentCents, 139000);
    assert.equal(all.body.totalsByCurrency.USD.baseRentCents, 5000);
    const entityA = await json(app, "GET", `/api/v1/rent-roll?entityId=${seeded.entityA.id}&limit=200`, undefined, { cookie });
    assert.equal(entityA.body.totalsByCurrency.CAD.baseRentCents, 130000);
    const child = all.body.items.find((row: { spaceCode: string }) => row.spaceCode === "STE-A");
    assert.equal(child.baseRentCents, 100000);
    const spaceSummary = await json(app, "GET", `/api/v1/spaces/${child.spaceId}/summary`, undefined, { cookie });
    assert.equal(spaceSummary.body.financials.CAD.chargesCents, 100000);
    const assetSummary = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}/summary`, undefined, { cookie });
    assert.equal(assetSummary.body.monthlyRentByCurrency.CAD, 130000);
    assert.equal(assetSummary.body.financials.CAD.chargesCents, 100000);
    void multi;
    await close(app, db);
  });
});

describe("AC-4 party filter and scoped access", () => {
  it("finds successor spaces by party and hides out-of-scope and restricted financials", async () => {
    const { app, db, cookie, seeded } = await setup();
    const guarantor = (
      await json(app, "POST", "/api/v1/parties", {
        kind: "person", displayName: "Example Guarantor", roles: [{ role: "guarantor", holdingEntityId: seeded.entityA.id }],
      }, { cookie })
    ).body;
    const agreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }, { partyId: guarantor.id, role: "guarantor" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 100000, depositCents: 50000, activate: true,
    }, { cookie });
    await postChargeAndPayment(app, cookie, agreement.body.id, seeded.party.id);
    const children = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const byTenant = await json(app, "GET", `/api/v1/rent-roll?partyId=${seeded.party.id}&limit=50`, undefined, { cookie });
    assert.equal(byTenant.body.items.filter((row: { agreementId: string }) => row.agreementId === agreement.body.id).length, 2);
    const byGuarantor = await json(app, "GET", `/api/v1/rent-roll?partyId=${guarantor.id}&limit=50`, undefined, { cookie });
    assert.equal(byGuarantor.body.items.every((row: { spaceId: string }) => children.some((child) => child.id === row.spaceId)), true);
    const merged = await mergeContinue(app, cookie, children.map((item) => item.id), "STE-M", 1200);
    const afterMerge = await json(app, "GET", `/api/v1/rent-roll?partyId=${seeded.party.id}&limit=50`, undefined, { cookie });
    assert.equal(afterMerge.body.items.some((row: { spaceId: string }) => row.spaceId === merged.id), true);

    await createUser(app, cookie, { email: "south.viewer@example.com", fullName: "South Viewer", role: "viewer" });
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie })).body.items
      .find((item: { email: string }) => item.email === "south.viewer@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityB.id], portfolioIds: [] }, { cookie });
    const outsider = await login(app, "south.viewer@example.com");
    const hiddenRoll = await json(app, "GET", "/api/v1/rent-roll?limit=50", undefined, { cookie: outsider.cookie });
    assert.equal(hiddenRoll.body.items.some((row: { agreementId: string }) => row.agreementId === agreement.body.id), false);
    assert.equal(hiddenRoll.body.totalsByCurrency.CAD, undefined);
    const hiddenPnl = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&spaceId=${merged.id}`, undefined, { cookie: outsider.cookie });
    assert.equal([403, 404].includes(hiddenPnl.status) || Object.keys(hiddenPnl.body.totalsByCurrency ?? {}).length === 0, true);
    const hiddenDossier = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie: outsider.cookie });
    assert.equal([403, 404].includes(hiddenDossier.status), true);

    await createUser(app, cookie, { email: "occupant.portal@example.com", fullName: "Occupant Portal", role: "occupant_portal" });
    const occupant = await login(app, "occupant.portal@example.com");
    const restricted = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie: occupant.cookie });
    assert.equal(restricted.status, 403);
    await close(app, db);
  });
});

describe("AC-5 as-of dates termination and non-continuity", () => {
  it("keeps historical layout, drops inactive agreements, and leaves unrelated spaces unchanged", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const successors = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const before = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=${BEFORE}`, undefined, { cookie });
    assert.equal(before.body.items.some((row: { spaceId: string }) => row.spaceId === seeded.space.id), true);
    assert.equal(before.body.items.find((row: { spaceId: string }) => row.spaceId === seeded.space.id).agreementId, agreement.id);
    assert.equal(before.body.items.some((row: { spaceId: string }) => successors.some((item) => item.id === row.spaceId)), false);
    const onDay = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=${TODAY}`, undefined, { cookie });
    assert.equal(onDay.body.items.some((row: { spaceId: string }) => row.spaceId === seeded.space.id), false);
    assert.equal(onDay.body.items.filter((row: { spaceId: string }) => successors.some((item) => item.id === row.spaceId)).length, 2);

    const vacant = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "VAC-S", name: "Vacant Split", spaceType: "storage", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const vacantSplit = await json(app, "POST", `/api/v1/spaces/${vacant.id}/split`, {
      successors: [{ code: "VAC-A", name: "A", areaSqFt: 100 }, { code: "VAC-B", name: "B", areaSqFt: 100 }],
      expectedVersions: { [vacant.id]: 1 },
      occupancyResolution: "none",
      reason: "Vacant split without continuity",
    }, idem(cookie));
    assert.equal(vacantSplit.status, 200, JSON.stringify(vacantSplit.body));
    const vacantRoll = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    for (const successor of vacantSplit.body.successors) {
      const row = vacantRoll.body.items.find((item: { spaceId: string }) => item.spaceId === successor.id);
      assert.equal(row.agreementId, null);
    }

    const draftSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "DR-1", name: "Draft Space", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [draftSpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 1000, depositCents: 0, activate: false,
    }, { cookie });

    const expiredSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "EX-1", name: "Expired Space", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [expiredSpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-05-01", baseRentCents: 1000, depositCents: 0, activate: true,
    }, { cookie });

    await json(app, "POST", `/api/v1/agreements/${agreement.id}/terminate`, {
      moveOutDate: TODAY, reason: "Ended occupancy",
    }, { cookie });
    const terminatedRoll = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    assert.equal(terminatedRoll.body.items.some((row: { agreementId: string }) => row.agreementId === agreement.id), false);
    const childSummary = await json(app, "GET", `/api/v1/spaces/${successors[0].id}/summary`, undefined, { cookie });
    assert.equal(childSummary.body.agreements.current.some((row: { id: string }) => row.id === agreement.id), false);
    const later = await json(app, "POST", `/api/v1/spaces/${successors[0].id}/split`, {
      successors: [{ code: "STE-A1", name: "A1", areaSqFt: 300 }, { code: "STE-A2", name: "A2", areaSqFt: 300 }],
      expectedVersions: { [successors[0].id]: await spaceVersion(app, cookie, successors[0].id) },
      occupancyResolution: "none",
      reason: "Split after termination",
    }, idem(cookie));
    assert.equal(later.status, 200, JSON.stringify(later.body));
    const laterRoll = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    assert.equal(laterRoll.body.items.some((row: { agreementId: string }) => row.agreementId === agreement.id), false);

    const settledSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "ST-1", name: "Settled Space", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const settled = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [settledSpace.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 2000, depositCents: 0, activate: true,
    }, { cookie });
    const settledKids = await splitContinue(app, cookie, settledSpace.id, ["ST-A", "ST-B"]);
    await json(app, "POST", `/api/v1/agreements/${settled.body.id}/terminate`, {
      moveOutDate: TODAY, reason: "Settled occupancy", status: "settled",
    }, { cookie });
    const settledSummary = await json(app, "GET", `/api/v1/spaces/${settledKids[0].id}/summary`, undefined, { cookie });
    assert.equal(settledSummary.body.agreements.current.some((row: { id: string }) => row.id === settled.body.id), false);

    const direct = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "DIR-1", name: "Direct Lease", spaceType: "commercial", areaSqFt: 200, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const directAgreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [direct.id], parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 15000, depositCents: 0, activate: true,
    }, { cookie });
    const directRoll = await json(app, "GET", "/api/v1/rent-roll?limit=200", undefined, { cookie });
    const directRow = directRoll.body.items.find((row: { spaceId: string }) => row.spaceId === direct.id);
    assert.equal(directRow.agreementId, directAgreement.body.id);
    assert.equal(directRow.continuedFromLineage, false);
    await close(app, db);
  });
});

describe("AC-6 tenant rollups follow continued agreements", () => {
  it("shows continued tenants once on spaces, parents, and dossiers until termination", async () => {
    const { app, db, cookie, seeded } = await setup();
    const parent = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "BLDG-A", name: "Sample Building", spaceType: "commercial", areaSqFt: 2000, effectiveFrom: "2026-01-01", isExclusive: false,
      }, { cookie })
    ).body;
    await json(app, "PATCH", `/api/v1/spaces/${seeded.space.id}`, { parentSpaceId: parent.id }, { cookie });
    const guarantor = (
      await json(app, "POST", "/api/v1/parties", {
        kind: "person", displayName: "Example Guarantor", roles: [{ role: "guarantor", holdingEntityId: seeded.entityA.id }],
      }, { cookie })
    ).body;
    const agreement = await json(app, "POST", "/api/v1/agreements", {
      holdingEntityId: seeded.entityA.id, spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }, { partyId: guarantor.id, role: "guarantor" }],
      startDate: "2026-01-01", endDate: "2026-12-31", baseRentCents: 100000, depositCents: 0, activate: true,
    }, { cookie });
    const children = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const parentSummary = await json(app, "GET", `/api/v1/spaces/${parent.id}/summary`, undefined, { cookie });
    assert.equal(parentSummary.body.tenants.filter((name: string) => name === "Example Occupant Co").length, 1);
    assert.equal(parentSummary.body.tenants.includes("Example Guarantor"), false);
    const childSummary = await json(app, "GET", `/api/v1/spaces/${children[0].id}/summary`, undefined, { cookie });
    assert.deepEqual(childSummary.body.tenants, ["Example Occupant Co"]);
    const merged = await mergeContinue(app, cookie, children.map((item) => item.id), "STE-M", 1200);
    const mergedSummary = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie });
    assert.deepEqual(mergedSummary.body.tenants, ["Example Occupant Co"]);
    await json(app, "POST", `/api/v1/agreements/${agreement.body.id}/terminate`, {
      moveOutDate: TODAY, reason: "Ended occupancy",
    }, { cookie });
    const after = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie });
    assert.equal(after.body.tenants.includes("Example Occupant Co"), false);
    await close(app, db);
  });
});

describe("AC-7 space-filtered ledger reports inherit continued history", () => {
  it("returns continued charges and payments once on successors and keeps unrelated records out", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const posted = await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const unrelated = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "UN-1", name: "Unrelated", spaceType: "storage", areaSqFt: 50, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const repairs = await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${seeded.entityA.id}&limit=200`, undefined, { cookie });
    const expenseAccount = repairs.body.items.find((item: { code: string }) => item.code === "5000");
    const expense = await json(app, "POST", "/api/v1/ledger/expenses", {
      holdingEntityId: seeded.entityA.id, accountId: expenseAccount.id, amountCents: 2500, expenseDate: "2026-06-03", paidNow: true,
      spaceId: seeded.space.id, assetId: seeded.assetA.id,
    }, idem(cookie));
    assert.equal(expense.status, 200, JSON.stringify(expense.body));
    const beforeUnfiltered = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}`, undefined, { cookie });
    const beforeAsset = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&assetId=${seeded.assetA.id}`, undefined, { cookie });
    const successors = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const afterUnfiltered = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}`, undefined, { cookie });
    const afterAsset = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&assetId=${seeded.assetA.id}`, undefined, { cookie });
    assert.deepEqual(afterUnfiltered.body.totalsByCurrency, beforeUnfiltered.body.totalsByCurrency);
    assert.deepEqual(afterAsset.body.totalsByCurrency, beforeAsset.body.totalsByCurrency);

    for (const successor of successors) {
      const pnl = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&spaceId=${successor.id}`, undefined, { cookie });
      assert.equal(pnl.body.totalsByCurrency.CAD.incomeCents, 100000);
      const noi = await json(app, "GET", `/api/v1/ledger/reports/noi?from=2026-01-01&to=${TODAY}&spaceId=${successor.id}`, undefined, { cookie });
      assert.equal(noi.body.totalsByCurrency.CAD.operatingIncomeCents, 100000);
      const cash = await json(app, "GET", `/api/v1/ledger/reports/cash-flow?from=2026-01-01&to=${TODAY}&spaceId=${successor.id}`, undefined, { cookie });
      assert.equal(cash.body.totalsByCurrency.CAD.inflowCents >= 40000, true);
      const tb = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=${TODAY}&spaceId=${successor.id}`, undefined, { cookie });
      assert.equal(tb.body.totalsByCurrency.CAD.debitCents, tb.body.totalsByCurrency.CAD.creditCents);
      const gl = await json(app, "GET", `/api/v1/ledger/reports/general-ledger?accountId=${income.id}&spaceId=${successor.id}&from=2026-01-01&to=${TODAY}`, undefined, { cookie });
      assert.equal(gl.body.items.length, 1);
      assert.equal(gl.body.items[0].creditCents, 100000);
      const aging = await json(app, "GET", `/api/v1/ledger/aging?asOf=${TODAY}&spaceId=${successor.id}`, undefined, { cookie });
      assert.equal(aging.body.items.some((item: { agreementId: string }) => item.agreementId === agreement.id), true);
      const charges = await json(app, "GET", `/api/v1/ledger/charges?spaceId=${successor.id}&limit=50`, undefined, { cookie });
      assert.equal(charges.body.items.filter((item: { id: string }) => item.id === posted.charge.id).length, 1);
      const entries = await json(app, "GET", `/api/v1/ledger/entries?spaceId=${successor.id}&limit=50`, undefined, { cookie });
      const ids = entries.body.items.map((item: { id: string }) => item.id);
      assert.equal(ids.length, new Set(ids).size);
      assert.equal(entries.body.items.some((item: { sourceType: string }) => item.sourceType === "charge"), true);
    }

    const beforeCutoff = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=${BEFORE}&spaceId=${successors[0].id}`, undefined, { cookie });
    assert.equal(beforeCutoff.body.totalsByCurrency.CAD, undefined);
    const unrelatedPnl = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&spaceId=${unrelated.id}`, undefined, { cookie });
    assert.equal(unrelatedPnl.body.totalsByCurrency.CAD, undefined);
    const successorExpense = await json(app, "GET", `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&spaceId=${successors[0].id}`, undefined, { cookie });
    assert.equal(successorExpense.body.totalsByCurrency.CAD.expenseCents, 0);

    const reversed = await json(app, "POST", `/api/v1/ledger/entries/${posted.charge.journalEntryId}/reverse`, {
      reason: "Correct posted charge", postingDate: TODAY,
    }, idem(cookie));
    assert.equal(reversed.status, 200, JSON.stringify(reversed.body));
    const glAfter = await json(app, "GET", `/api/v1/ledger/reports/general-ledger?accountId=${income.id}&spaceId=${successors[0].id}&from=2026-01-01&to=${TODAY}`, undefined, { cookie });
    assert.equal(glAfter.body.items.some((item: { debitCents: number }) => item.debitCents === 100000), true);

    const merged = await mergeContinue(app, cookie, successors.map((item) => item.id), "STE-M", 1200);
    const mergedCharges = await json(app, "GET", `/api/v1/ledger/charges?spaceId=${merged.id}&limit=50`, undefined, { cookie });
    assert.equal(mergedCharges.body.items.filter((item: { agreementId: string }) => item.agreementId === agreement.id).length, 1);

    const noneSpace = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "NC-1", name: "No Continuity", spaceType: "storage", areaSqFt: 80, effectiveFrom: "2026-01-01",
      }, { cookie })
    ).body;
    const noneSplit = await json(app, "POST", `/api/v1/spaces/${noneSpace.id}/split`, {
      successors: [{ code: "NC-A", name: "A", areaSqFt: 40 }, { code: "NC-B", name: "B", areaSqFt: 40 }],
      expectedVersions: { [noneSpace.id]: 1 }, reason: "No continuity",
    }, idem(cookie));
    const noneCharges = await json(app, "GET", `/api/v1/ledger/charges?spaceId=${noneSplit.body.successors[0].id}&limit=50`, undefined, { cookie });
    assert.equal(noneCharges.body.items.length, 0);
    await close(app, db);
  });
});

describe("AC-8 dossiers list continued agreements once", () => {
  it("shows full continued financials on space, asset, and party dossiers", async () => {
    const { app, db, cookie, seeded } = await setup();
    const parent = (
      await json(app, "POST", "/api/v1/spaces", {
        assetId: seeded.assetA.id, code: "BLDG-A", name: "Sample Building", spaceType: "commercial", areaSqFt: 2000, effectiveFrom: "2026-01-01", isExclusive: false,
      }, { cookie })
    ).body;
    const patched = await json(app, "PATCH", `/api/v1/spaces/${seeded.space.id}`, { parentSpaceId: parent.id }, { cookie });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const beforeAsset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}/summary`, undefined, { cookie });
    const children = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    for (const child of children) {
      const summary = await json(app, "GET", `/api/v1/spaces/${child.id}/summary`, undefined, { cookie });
      assert.equal(summary.body.agreements.current.filter((row: { id: string }) => row.id === agreement.id).length, 1);
      assert.equal(summary.body.financials.CAD.chargesCents, 100000);
      assert.equal(summary.body.financials.CAD.collectionsCents, 40000);
      assert.equal(summary.body.financials.CAD.outstandingCents, 60000);
    }
    const parentSummary = await json(app, "GET", `/api/v1/spaces/${parent.id}/summary`, undefined, { cookie });
    assert.equal(parentSummary.body.agreements.current.filter((row: { id: string }) => row.id === agreement.id).length, 1);
    const merged = await mergeContinue(app, cookie, children.map((item) => item.id), "STE-M", 1200);
    const mergedSummary = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie });
    assert.equal(mergedSummary.body.agreements.current.filter((row: { id: string }) => row.id === agreement.id).length, 1);
    const afterAsset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}/summary`, undefined, { cookie });
    assert.equal(afterAsset.body.monthlyRentByCurrency.CAD, beforeAsset.body.monthlyRentByCurrency.CAD);
    assert.equal(afterAsset.body.financials.CAD.chargesCents, beforeAsset.body.financials.CAD.chargesCents);
    const currentAgreement = afterAsset.body.agreements.current.find((row: { id: string }) => row.id === agreement.id);
    assert.equal(currentAgreement.spaces.some((space: { id: string }) => space.id === merged.id), true);
    assert.equal(currentAgreement.spaces.some((space: { id: string }) => space.id === seeded.space.id), false);
    const party = await json(app, "GET", `/api/v1/parties/${seeded.party.id}/summary`, undefined, { cookie });
    assert.equal(party.body.currentSpaces.some((space: { id: string }) => space.id === merged.id), true);
    await json(app, "POST", `/api/v1/agreements/${agreement.id}/terminate`, {
      moveOutDate: TODAY, reason: "Ended occupancy",
    }, { cookie });
    const historical = await json(app, "GET", `/api/v1/spaces/${merged.id}/summary`, undefined, { cookie });
    assert.equal(historical.body.agreements.historical.some((row: { id: string }) => row.id === agreement.id), true);
    assert.equal(historical.body.financials.CAD.chargesCents, 100000);
    await close(app, db);
  });
});

describe("AC-9 reads leave stored history unchanged", () => {
  it("does not rewrite agreement spaces, footprints, continuity, charges, or journals", async () => {
    const { app, db, cookie, seeded } = await setup();
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await postChargeAndPayment(app, cookie, agreement.id, seeded.party.id);
    const children = await splitContinue(app, cookie, seeded.space.id, ["STE-A", "STE-B"]);
    const merged = await mergeContinue(app, cookie, children.map((item) => item.id), "STE-M", 1200);
    const before = await snapshotHistory(db);
    const urls = [
      "/api/v1/rent-roll?limit=50",
      `/api/v1/spaces/${merged.id}/summary`,
      `/api/v1/spaces/${children[0].id}/summary`,
      `/api/v1/assets/${seeded.assetA.id}/summary`,
      `/api/v1/parties/${seeded.party.id}/summary`,
      `/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=${TODAY}&spaceId=${merged.id}`,
      `/api/v1/ledger/charges?spaceId=${merged.id}&limit=50`,
      `/api/v1/ledger/entries?spaceId=${merged.id}&limit=50`,
      `/api/v1/ledger/aging?asOf=${TODAY}&spaceId=${merged.id}`,
      `/api/v1/agreements/${agreement.id}`,
    ];
    for (const url of urls) {
      const result = await json(app, "GET", url, undefined, { cookie });
      assert.equal(result.status, 200, url);
    }
    const after = await snapshotHistory(db);
    assert.deepEqual(after, before);
    assert.equal(before.agreementSpaces.every((row) => row.space_id === seeded.space.id), true);
    const charge = before.charges[0];
    assert.equal(charge.space_id, seeded.space.id);
    await close(app, db);
  });
});

describe("AC-12 OpenAPI additive fields and existing requests", () => {
  it("documents continued rent roll fields and keeps existing rent roll requests working", async () => {
    const yaml = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as {
      paths: Record<string, { get?: { description?: string; parameters?: Array<{ name?: string; description?: string }> } }>;
      components: { schemas: { RentRollPage: { properties: Record<string, unknown> } } };
    };
    await SwaggerParser.validate(openApiYamlPath());
    const rentRoll = yaml.components.schemas.RentRollPage.properties as {
      items: { items: { properties: Record<string, unknown> } };
      totalsByCurrency: unknown;
    };
    assert.ok(rentRoll.totalsByCurrency);
    assert.ok(rentRoll.items.items.properties.continuedFromLineage);
    const schema = readFileSync(new URL("../../../web/src/api/schema.d.ts", import.meta.url), "utf8");
    const { app, db, cookie, seeded } = await setup();
    await createActiveAgreement(app, cookie, seeded);
    const roll = await json(app, "GET", "/api/v1/rent-roll?limit=50", undefined, { cookie });
    assert.equal(roll.status, 200);
    assert.equal(typeof roll.body.totalsByCurrency, "object");
    assert.equal(typeof roll.body.items[0].continuedFromLineage, "boolean");
    const yamlText = readFileSync(openApiYamlPath(), "utf8");
    assert.match(yamlText, /continuedFromLineage/);
    assert.match(yamlText, /totalsByCurrency/);
    assert.match(yamlText, /occupancy continuity/);
    assert.match(schema, /continuedFromLineage|totalsByCurrency|RentRollPage/);
    await close(app, db);
  });
});
