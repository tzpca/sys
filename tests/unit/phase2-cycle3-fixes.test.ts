import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";
import { createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

function accountNet(report: { totalsByCurrency: Record<string, { accounts: Array<{ code: string; debitCents: number; creditCents: number }> }> }, code: string) {
  const accounts = Object.values(report.totalsByCurrency).flatMap((bucket) => bucket.accounts);
  const row = accounts.find((account) => account.code === code);
  return { debitCents: row?.debitCents ?? 0, creditCents: row?.creditCents ?? 0 };
}

async function creditsBalance(app: Parameters<typeof json>[0], cookie: string, holdingEntityId: string) {
  const trial = await json(app, "GET", `/api/v1/ledger/reports/trial-balance?asOf=2026-01-31&holdingEntityId=${holdingEntityId}`, undefined, { cookie });
  return accountNet(trial.body, "2200");
}

describe("Phase 2 cycle 3 fixes", () => {
  it("keeps 2200 and unappliedCredit in sync after reversing a credit-allocated charge", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: 40000, paymentDate: "2026-01-08", method: "cheque",
    }, idemHeaders(cookie));
    assert.equal(payment.body.unallocatedCents, 40000);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", amountCents: 40000, overrideReason: "Cycle 3 credit allocation",
      serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(charge.status, 200);
    const allocated = await json(app, "POST", "/api/v1/ledger/credits/allocate", {
      agreementId: agreement.id, postingDate: "2026-01-09", allocations: [{ chargeId: charge.body.id, amountCents: 40000 }],
    }, idemHeaders(cookie));
    assert.equal(allocated.status, 200);

    const reversed = await json(app, "POST", `/api/v1/ledger/entries/${charge.body.journalEntryId}/reverse`, {
      reason: "Credit-settled charge reversed", postingDate: "2026-01-10",
    }, idemHeaders(cookie));
    assert.equal(reversed.status, 200);

    const credits = await creditsBalance(app, cookie, seeded.entityA.id);
    const statement = await json(app, "GET", `/api/v1/ledger/statements?agreementId=${agreement.id}`, undefined, { cookie });
    assert.equal(credits.debitCents, 0);
    assert.equal(credits.creditCents, 40000);
    assert.equal(statement.body.items[0].unappliedCreditCents, 40000);

    const refund = await json(app, "POST", "/api/v1/ledger/credits/refund", {
      agreementId: agreement.id, amountCents: 40000, postingDate: "2026-01-11",
    }, idemHeaders(cookie));
    assert.equal(refund.status, 200);
    const after = await creditsBalance(app, cookie, seeded.entityA.id);
    assert.equal(after.debitCents, 0);
    assert.equal(after.creditCents, 0);
    await app.close();
    await db.close();
  });

  it("keeps 2200 and unappliedCredit in sync after reversing a deposit-applied charge", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const receipt = await json(app, "POST", "/api/v1/ledger/deposits/receipts", {
      agreementId: agreement.id, amountCents: 50000, receiptDate: "2026-01-02",
    }, idemHeaders(cookie));
    assert.equal(receipt.status, 200);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", amountCents: 30000, overrideReason: "Cycle 3 deposit application",
      serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(charge.status, 200);
    const settled = await json(app, "POST", "/api/v1/ledger/deposits/settlements", {
      agreementId: agreement.id, settlementDate: "2026-01-15",
      applications: [{ chargeId: charge.body.id, amountCents: 30000 }],
    }, idemHeaders(cookie));
    assert.equal(settled.status, 200);

    const reversed = await json(app, "POST", `/api/v1/ledger/entries/${charge.body.journalEntryId}/reverse`, {
      reason: "Deposit-settled charge reversed", postingDate: "2026-01-16",
    }, idemHeaders(cookie));
    assert.equal(reversed.status, 200);

    const credits = await creditsBalance(app, cookie, seeded.entityA.id);
    const statement = await json(app, "GET", `/api/v1/ledger/statements?agreementId=${agreement.id}`, undefined, { cookie });
    assert.equal(credits.debitCents, 0);
    assert.equal(credits.creditCents, 30000);
    assert.equal(statement.body.items[0].unappliedCreditCents, 30000);

    const refund = await json(app, "POST", "/api/v1/ledger/credits/refund", {
      agreementId: agreement.id, amountCents: 30000, postingDate: "2026-01-17",
    }, idemHeaders(cookie));
    assert.equal(refund.status, 200);
    const after = await creditsBalance(app, cookie, seeded.entityA.id);
    assert.equal(after.creditCents, 0);
    await app.close();
    await db.close();
  });
});
