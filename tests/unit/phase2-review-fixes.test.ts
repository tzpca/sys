import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bootstrapAdmin, createTestApp, createUser, json, login, seedPortfolio } from "./helpers.js";
import { accountByCode, accountByKey, createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

describe("Phase 2 review fixes", () => {
  it("voids reversed charges, payments, expenses, and bill payments in derived balances", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    const reversedCharge = await json(app, "POST", `/api/v1/ledger/entries/${charge.body.journalEntryId}/reverse`, {
      reason: "Posted in error", postingDate: "2026-01-02",
    }, idemHeaders(cookie));
    assert.equal(reversedCharge.status, 200);
    const chargeAfter = await json(app, "GET", `/api/v1/ledger/charges/${charge.body.id}`, undefined, { cookie });
    assert.equal(chargeAfter.body.status, "reversed");
    assert.equal(chargeAfter.body.openCents, 0);
    const aging = await json(app, "GET", "/api/v1/ledger/aging?asOf=2026-01-31", undefined, { cookie });
    assert.equal(aging.body.items.some((item: { agreementId: string }) => item.agreementId === agreement.id), false);
    const roll = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=2026-01-31`, undefined, { cookie });
    const row = roll.body.items.find((item: { agreementId: string }) => item.agreementId === agreement.id);
    assert.equal(row.outstandingCents, 0);

    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: 25000, paymentDate: "2026-01-10", method: "cheque",
    }, idemHeaders(cookie));
    assert.equal(payment.body.unallocatedCents, 25000);
    await json(app, "POST", `/api/v1/ledger/entries/${payment.body.journalEntryId}/reverse`, {
      reason: "Payment reversed", postingDate: "2026-01-11",
    }, idemHeaders(cookie));
    const statement = await json(app, "GET", `/api/v1/ledger/statements?agreementId=${agreement.id}`, undefined, { cookie });
    assert.equal(statement.body.items[0].unappliedCreditCents, 0);
    const refund = await json(app, "POST", "/api/v1/ledger/credits/refund", {
      agreementId: agreement.id, amountCents: 25000, postingDate: "2026-01-12",
    }, idemHeaders(cookie));
    assert.equal(refund.status, 409);

    const repairs = await accountByCode(app, cookie, seeded.entityA.id, "5000");
    const unpaid = await json(app, "POST", "/api/v1/ledger/expenses", {
      holdingEntityId: seeded.entityA.id, accountId: repairs.id, amountCents: 8000, expenseDate: "2026-01-09", paidNow: false, dueDate: "2026-01-20",
    }, idemHeaders(cookie));
    const billPay = await json(app, "POST", `/api/v1/ledger/expenses/${unpaid.body.id}/payments`, {
      amountCents: 8000, paymentDate: "2026-01-10", method: "bank_transfer",
    }, idemHeaders(cookie));
    assert.equal(billPay.body.openCents, 0);
    const billPayment = await db.get<{ journal_entry_id: string }>(
      "SELECT journal_entry_id FROM bill_payments WHERE expense_id = ?",
      [unpaid.body.id],
    );
    await json(app, "POST", `/api/v1/ledger/entries/${billPayment?.journal_entry_id}/reverse`, {
      reason: "Bill payment reversed", postingDate: "2026-01-11",
    }, idemHeaders(cookie));
    const reopened = await json(app, "GET", `/api/v1/ledger/expenses/${unpaid.body.id}`, undefined, { cookie });
    assert.equal(reopened.body.openCents, 8000);
    assert.equal(reopened.body.paymentStatus, "unpaid");
    await json(app, "POST", `/api/v1/ledger/entries/${unpaid.body.journalEntryId}/reverse`, {
      reason: "Expense reversed", postingDate: "2026-01-12",
    }, idemHeaders(cookie));
    const voided = await json(app, "GET", `/api/v1/ledger/expenses/${unpaid.body.id}`, undefined, { cookie });
    assert.equal(voided.body.paymentStatus, "voided");
    assert.equal(voided.body.openCents, 0);
    await app.close();
    await db.close();
  });

  it("rejects cross-agreement allocations and deposit applications", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const first = await createActiveAgreement(app, cookie, seeded);
    const space2 = (await json(app, "POST", "/api/v1/spaces", {
      assetId: seeded.assetA.id, code: "STE-210", name: "Sample Suite 210", spaceType: "commercial", effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie })).body;
    const second = await createActiveAgreement(app, cookie, { ...seeded, space: space2 });
    const chargeB = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: second.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    const crossPay = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: first.id, amountCents: 100000, paymentDate: "2026-01-10", method: "cheque",
      allocations: [{ chargeId: chargeB.body.id, amountCents: 100000 }],
    }, idemHeaders(cookie));
    assert.equal(crossPay.status, 400);
    await json(app, "POST", "/api/v1/ledger/deposits/receipts", {
      agreementId: first.id, amountCents: 50000, receiptDate: "2026-01-02",
    }, idemHeaders(cookie));
    const crossSettle = await json(app, "POST", "/api/v1/ledger/deposits/settlements", {
      agreementId: first.id, settlementDate: "2026-01-20",
      applications: [{ chargeId: chargeB.body.id, amountCents: 10000 }],
    }, idemHeaders(cookie));
    assert.equal(crossSettle.status, 400);
    await app.close();
    await db.close();
  });

  it("scopes book lookup, documents the route, and records unmatch entity on audit", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    await setupLedger(app, cookie, seeded.entityB.id);
    await createUser(app, cookie, { email: "viewer.demo@example.com", fullName: "Viewer", role: "viewer" });
    const users = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie })).body.items;
    const viewerUser = users.find((item: { email: string }) => item.email === "viewer.demo@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id], portfolioIds: [] }, { cookie });
    const viewer = await login(app, "viewer.demo@example.com");
    const visible = await json(app, "GET", `/api/v1/ledger/books/by-entity/${seeded.entityA.id}`, undefined, { cookie: viewer.cookie });
    assert.equal(visible.status, 200);
    const hidden = await json(app, "GET", `/api/v1/ledger/books/by-entity/${seeded.entityB.id}`, undefined, { cookie: viewer.cookie });
    assert.equal(hidden.status, 404);
    const yaml = await json(app, "GET", "/api/v1/openapi.json");
    assert.ok(yaml.body.paths["/ledger/books/by-entity/{id}"]);

    const cashA = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const cashB = await accountByKey(app, cookie, seeded.entityB.id, "cash_operating");
    const incomeB = await accountByKey(app, cookie, seeded.entityB.id, "rental_income");
    const bank = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cashA.id, last4: "1234",
    }, idemHeaders(cookie));
    const csv = "date,description,amount,reference\n2026-01-15,Sample deposit,100.00,REF-1\n2026-01-15,Sample deposit,100.00,REF-1";
    const preview = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports/preview`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
    }, { cookie });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.rows[1].duplicate, true);
    const commit = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
    }, idemHeaders(cookie));
    assert.equal(commit.status, 200);
    assert.equal(commit.body.imported, 1);
    const otherEntry = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityB.id, postingDate: "2026-01-15",
      lines: [
        { accountId: cashB.id, debitCents: 10000, creditCents: 0 },
        { accountId: incomeB.id, debitCents: 0, creditCents: 10000 },
      ],
    }, idemHeaders(cookie));
    const lines = await json(app, "GET", `/api/v1/ledger/bank-accounts/${bank.body.id}/statement-lines?limit=50`, undefined, { cookie });
    const crossMatch = await json(app, "POST", "/api/v1/ledger/matches", {
      statementLineIds: [lines.body.items[0].id],
      journalLineIds: [otherEntry.body.lines[0].id],
    }, idemHeaders(cookie));
    assert.equal(crossMatch.status, 400);
    await app.close();
    await db.close();
  });

  it("deduplicates split reconciliation matches, classifies loan cash flow, and audits deposit_due charges", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const loans = await accountByCode(app, cookie, seeded.entityA.id, "2500");
    const loan = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-08",
      lines: [
        { accountId: cash.id, debitCents: 50000, creditCents: 0 },
        { accountId: loans.id, debitCents: 0, creditCents: 50000 },
      ],
    }, idemHeaders(cookie));
    assert.equal(loan.status, 200);
    const cashFlow = await json(app, "GET", "/api/v1/ledger/reports/cash-flow?from=2026-01-01&to=2026-01-31", undefined, { cookie });
    assert.equal(cashFlow.body.totalsByCurrency.CAD.categories.financing_owner, 50000);

    const agreement = await createActiveAgreement(app, cookie, seeded);
    const due = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "deposit_due", amountCents: 50000,
      serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { ...idemHeaders(cookie), "x-correlation-id": "corr-deposit-due" });
    assert.equal(due.status, 200);
    const audit = await db.get<Record<string, unknown>>(
      "SELECT * FROM audit_events WHERE action = 'ledger.charge.deposit_due' AND correlation_id = 'corr-deposit-due'",
    );
    assert.ok(audit);
    assert.equal(audit?.holding_entity_id, seeded.entityA.id);
    assert.equal(audit?.category, "financial");

    const bank = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cash.id, last4: "1234",
    }, idemHeaders(cookie));
    await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: "date,description,amount,reference\n2026-01-08,Sample loan,500.00,LOAN-1",
      mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
      openingBalanceCents: 0, closingBalanceCents: 50000,
    }, idemHeaders(cookie));
    const statementLines = await json(app, "GET", `/api/v1/ledger/bank-accounts/${bank.body.id}/statement-lines?limit=50`, undefined, { cookie });
    const cashLine = loan.body.lines.find((line: { accountId: string }) => line.accountId === cash.id);
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const firstHalf = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-09",
      lines: [
        { accountId: cash.id, debitCents: 25000, creditCents: 0 },
        { accountId: income.id, debitCents: 0, creditCents: 25000 },
      ],
    }, idemHeaders(cookie));
    const secondHalf = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-09",
      lines: [
        { accountId: cash.id, debitCents: 25000, creditCents: 0 },
        { accountId: income.id, debitCents: 0, creditCents: 25000 },
      ],
    }, idemHeaders(cookie));
    await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: "date,description,amount,reference\n2026-01-09,Split deposit,500.00,SPLIT-1",
      mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
    }, idemHeaders(cookie));
    const splitLines = await json(app, "GET", `/api/v1/ledger/bank-accounts/${bank.body.id}/statement-lines?limit=50`, undefined, { cookie });
    const splitLine = splitLines.body.items.find((item: { reference: string }) => item.reference === "SPLIT-1");
    const splitMatch = await json(app, "POST", "/api/v1/ledger/matches", {
      statementLineIds: [splitLine.id],
      journalLineIds: [
        firstHalf.body.lines.find((line: { accountId: string }) => line.accountId === cash.id).id,
        secondHalf.body.lines.find((line: { accountId: string }) => line.accountId === cash.id).id,
      ],
    }, idemHeaders(cookie));
    assert.equal(splitMatch.status, 200);
    const matched = await json(app, "POST", "/api/v1/ledger/matches", {
      statementLineIds: [statementLines.body.items.find((item: { reference: string }) => item.reference === "LOAN-1").id],
      journalLineIds: [cashLine.id],
    }, idemHeaders(cookie));
    assert.equal(matched.status, 200);
    const recon = await json(app, "POST", "/api/v1/ledger/reconciliations", {
      bankAccountId: bank.body.id, statementStart: "2026-01-01", statementEnd: "2026-01-31",
      openingBalanceCents: 0, closingBalanceCents: 100000,
    }, idemHeaders(cookie));
    const detail = await json(app, "GET", `/api/v1/ledger/reconciliations/${recon.body.id}`, undefined, { cookie });
    assert.equal(detail.body.clearedLines.length, 2);
    assert.equal(detail.body.differenceCents, 0);
    const matchId = matched.body.matchIds[0];
    await json(app, "POST", `/api/v1/ledger/matches/${matchId}/unmatch`, { reason: "Need rematch" }, idemHeaders(cookie));
    const unmatchAudit = await db.get<Record<string, unknown>>(
      "SELECT * FROM audit_events WHERE action = 'ledger.match.unmatch' ORDER BY occurred_at DESC LIMIT 1",
    );
    assert.equal(unmatchAudit?.holding_entity_id, seeded.entityA.id);
    await app.close();
    await db.close();
  });
});
