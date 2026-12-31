import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";
import { createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

function accountNet(report: { totalsByCurrency: Record<string, { accounts: Array<{ code: string; debitCents: number; creditCents: number }> }> }, code: string) {
  const accounts = Object.values(report.totalsByCurrency).flatMap((bucket) => bucket.accounts);
  const row = accounts.find((account) => account.code === code);
  return { debitCents: row?.debitCents ?? 0, creditCents: row?.creditCents ?? 0 };
}

describe("Phase 2 cycle 2 fixes", () => {
  it("keeps 1100 and 2200 synchronized when reversing a paid charge", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(charge.status, 200);
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id,
      agreementId: agreement.id,
      amountCents: charge.body.amountCents,
      paymentDate: "2026-01-10",
      method: "cheque",
      allocations: [{ chargeId: charge.body.id, amountCents: charge.body.amountCents }],
    }, idemHeaders(cookie));
    assert.equal(payment.status, 200);
    assert.equal(payment.body.unallocatedCents, 0);

    const reversed = await json(app, "POST", `/api/v1/ledger/entries/${charge.body.journalEntryId}/reverse`, {
      reason: "Paid charge posted in error", postingDate: "2026-01-11",
    }, idemHeaders(cookie));
    assert.equal(reversed.status, 200);

    const chargeAfter = await json(app, "GET", `/api/v1/ledger/charges/${charge.body.id}`, undefined, { cookie });
    assert.equal(chargeAfter.body.status, "reversed");
    const statement = await json(app, "GET", `/api/v1/ledger/statements?agreementId=${agreement.id}`, undefined, { cookie });
    assert.equal(statement.body.items[0].unappliedCreditCents, charge.body.amountCents);

    const trial = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=2026-01-31&holdingEntityId=${seeded.entityA.id}`, undefined, { cookie });
    assert.equal(trial.status, 200);
    const ar = accountNet(trial.body, "1100");
    const credits = accountNet(trial.body, "2200");
    assert.equal(ar.debitCents, 0);
    assert.equal(ar.creditCents, 0);
    assert.equal(credits.debitCents, 0);
    assert.equal(credits.creditCents, charge.body.amountCents);
    assert.equal(trial.body.totalsByCurrency.CAD.debitCents, trial.body.totalsByCurrency.CAD.creditCents);

    const refund = await json(app, "POST", "/api/v1/ledger/credits/refund", {
      agreementId: agreement.id, amountCents: charge.body.amountCents, postingDate: "2026-01-12",
    }, idemHeaders(cookie));
    assert.equal(refund.status, 200);
    const afterRefund = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=2026-01-31&holdingEntityId=${seeded.entityA.id}`, undefined, { cookie });
    const creditsAfter = accountNet(afterRefund.body, "2200");
    assert.equal(creditsAfter.debitCents, 0);
    assert.equal(creditsAfter.creditCents, 0);
    await app.close();
    await db.close();
  });

  it("filters listed charges by assetId", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const first = await createActiveAgreement(app, cookie, seeded);
    const firstCharge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: first.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(firstCharge.status, 200);

    const assetB = (await json(app, "POST", "/api/v1/assets", {
      holdingEntityId: seeded.entityA.id, name: "Lakeside Sample Campus", assetClass: "mixed", address: "Sample Campus South",
    }, { cookie })).body;
    const spaceB = (await json(app, "POST", "/api/v1/spaces", {
      assetId: assetB.id, code: "STE-500", name: "Sample Suite 500", spaceType: "commercial", effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie })).body;
    const second = await createActiveAgreement(app, cookie, { ...seeded, space: spaceB });
    const secondCharge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: second.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(secondCharge.status, 200);

    const filtered = await json(app, "GET", `/api/v1/ledger/charges?assetId=${seeded.assetA.id}&limit=200`, undefined, { cookie });
    assert.equal(filtered.status, 200);
    const ids = filtered.body.items.map((item: { id: string }) => item.id);
    assert.equal(ids.includes(firstCharge.body.id), true);
    assert.equal(ids.includes(secondCharge.body.id), false);

    const other = await json(app, "GET", `/api/v1/ledger/charges?assetId=${assetB.id}&limit=200`, undefined, { cookie });
    const otherIds = other.body.items.map((item: { id: string }) => item.id);
    assert.equal(otherIds.includes(secondCharge.body.id), true);
    assert.equal(otherIds.includes(firstCharge.body.id), false);
    await app.close();
    await db.close();
  });
});
