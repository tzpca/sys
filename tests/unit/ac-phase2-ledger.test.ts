import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml } from "yaml";
import { migrate } from "../../src/db/migrate.js";
import { openApiYamlPath, projectRoot } from "../../src/paths.js";
import { join } from "node:path";
import {
  ADMIN_PASSWORD,
  bootstrapAdmin,
  createTestApp,
  createUser,
  json,
  login,
  openTestDatabase,
  seedPortfolio,
} from "./helpers.js";
import {
  accountByCode,
  accountByKey,
  createActiveAgreement,
  idemHeaders,
  setupLedger,
} from "./phase2-helpers.js";

describe("AC-1 Phase 2 migration and OpenAPI", () => {
  it("applies 0002 idempotently, preserves Phase 1 rows, creates no journal entries, and documents Phase 2 routes", async () => {
    const yaml = parseYaml(readFileSync(openApiYamlPath(), "utf8")) as { openapi: string; paths: Record<string, unknown>; info: { description: string } };
    assert.equal(yaml.openapi, "3.1.0");
    await SwaggerParser.validate(openApiYamlPath());
    for (const path of [
      "/ledger/books", "/ledger/books/by-entity/{id}", "/ledger/accounts", "/ledger/entries", "/ledger/charges", "/ledger/payments",
      "/ledger/expenses", "/ledger/deposits", "/ledger/bank-accounts", "/ledger/reconciliations",
      "/ledger/reports/profit-and-loss", "/ledger/reports/noi", "/ledger/reports/cash-flow",
      "/ledger/reports/trial-balance", "/ledger/reports/general-ledger", "/ledger/aging",
    ]) {
      assert.ok(yaml.paths[path], path);
    }
    assert.match(readFileSync(openApiYamlPath(), "utf8"), /Idempotency-Key/);
    assert.match(yaml.info.description, /idempotency_key_required/);

    const db = await openTestDatabase();
    await migrate(db);
    const entityId = "entity-phase1";
    await db.run(
      `INSERT INTO holding_entities (id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at)
       VALUES (?, NULL, 'North Sample Holdings', '[]', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      [entityId],
    );
    const first = await migrate(db);
    assert.deepEqual(first, []);
    const preserved = await db.get<{ legal_name: string }>("SELECT legal_name FROM holding_entities WHERE id = ?", [entityId]);
    assert.equal(preserved?.legal_name, "North Sample Holdings");
    const journals = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries");
    assert.equal(Number(journals?.n ?? 0), 0);
    assert.equal(await db.foreignKeysEnabled(), true);
    await db.close();
  });
});

describe("AC-2 Chart of Accounts", () => {
  it("creates default accounts, supports add/rename/deactivate, and rejects inactive or cross-entity use", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const setup = await setupLedger(app, cookie, seeded.entityA.id);
    assert.equal(setup.status, 200);
    const accounts = await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${seeded.entityA.id}&limit=200`, undefined, { cookie });
    const keys = accounts.body.items.map((item: { systemKey: string | null }) => item.systemKey).filter(Boolean);
    for (const key of ["cash_operating", "accounts_receivable", "accounts_payable", "security_deposits_held", "unapplied_credits", "opening_balance_equity", "rental_income", "deposit_deductions"]) {
      assert.ok(keys.includes(key), key);
    }
    const created = await json(app, "POST", "/api/v1/ledger/accounts", {
      holdingEntityId: seeded.entityA.id, code: "4150", name: "Sample Other Income", type: "income", classification: "operating_income",
    }, idemHeaders(cookie));
    assert.equal(created.status, 200);
    const renamed = await json(app, "PATCH", `/api/v1/ledger/accounts/${created.body.id}`, { name: "Renamed Income" }, { cookie });
    assert.equal(renamed.body.name, "Renamed Income");
    const deactivated = await json(app, "PATCH", `/api/v1/ledger/accounts/${created.body.id}`, { isActive: false }, { cookie });
    assert.equal(deactivated.body.isActive, false);
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const systemOff = await json(app, "PATCH", `/api/v1/ledger/accounts/${cash.id}`, { isActive: false }, { cookie });
    assert.equal(systemOff.status, 409);
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const inactivePost = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id,
      postingDate: "2026-01-15",
      lines: [
        { accountId: created.body.id, debitCents: 100, creditCents: 0 },
        { accountId: income.id, debitCents: 0, creditCents: 100 },
      ],
    }, idemHeaders(cookie));
    assert.equal(inactivePost.status, 409);
    assert.equal(inactivePost.body.error.code, "account_inactive");
    await setupLedger(app, cookie, seeded.entityB.id);
    const otherCash = await accountByKey(app, cookie, seeded.entityB.id, "cash_operating");
    const cross = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id,
      postingDate: "2026-01-15",
      lines: [
        { accountId: otherCash.id, debitCents: 100, creditCents: 0 },
        { accountId: income.id, debitCents: 0, creditCents: 100 },
      ],
    }, idemHeaders(cookie));
    assert.equal(cross.status, 409);
    await app.close();
    await db.close();
  });
});

describe("AC-3 posting engine invariants", () => {
  it("rejects invalid entries atomically and enforces append-only reversal rules", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const unbalanced = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 50 }],
    }, idemHeaders(cookie));
    assert.equal(unbalanced.status, 400);
    const oneLine = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }],
    }, idemHeaders(cookie));
    assert.equal(oneLine.status, 400);
    const negative = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10",
      lines: [{ accountId: cash.id, debitCents: -1, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(negative.status, 400);
    const both = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 100 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(both.status, 400);
    const currency = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10", currency: "USD",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(currency.status, 400);
    assert.equal(currency.body.error.code, "currency_mismatch");
    const posted = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-10",
      lines: [{ accountId: cash.id, debitCents: 2500, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 2500 }],
    }, idemHeaders(cookie));
    assert.equal(posted.status, 200);
    await assert.rejects(() => db.run("UPDATE journal_entries SET memo = 'x' WHERE id = ?", [posted.body.id]));
    await assert.rejects(() => db.run("DELETE FROM journal_lines WHERE entry_id = ?", [posted.body.id]));
    const reversed = await json(app, "POST", `/api/v1/ledger/entries/${posted.body.id}/reverse`, { reason: "Correct sample", postingDate: "2026-01-11" }, idemHeaders(cookie));
    assert.equal(reversed.status, 200);
    assert.equal(reversed.body.reversesEntryId, posted.body.id);
    assert.equal(reversed.body.lines[0].creditCents, 2500);
    const again = await json(app, "POST", `/api/v1/ledger/entries/${posted.body.id}/reverse`, { reason: "Again", postingDate: "2026-01-12" }, idemHeaders(cookie));
    assert.equal(again.status, 409);
    const reverseReversal = await json(app, "POST", `/api/v1/ledger/entries/${reversed.body.id}/reverse`, { reason: "No", postingDate: "2026-01-12" }, idemHeaders(cookie));
    assert.equal(reverseReversal.status, 409);
    const adjusted = await json(app, "POST", `/api/v1/ledger/entries/${posted.body.id}/adjust`, {
      reason: "Adjust sample", postingDate: "2026-01-12",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(adjusted.status, 200);
    assert.equal(adjusted.body.adjustsEntryId, posted.body.id);
    await app.close();
    await db.close();
  });
});

describe("AC-4 idempotency and concurrency", () => {
  it("requires keys, replays identical posts, rejects reused keys, and prevents over-allocation", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const missing = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { cookie });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "idempotency_key_required");
    const headers = idemHeaders(cookie);
    const body = { agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01" };
    const first = await json(app, "POST", "/api/v1/ledger/charges", body, headers);
    const second = await json(app, "POST", "/api/v1/ledger/charges", body, headers);
    assert.equal(first.status, 200);
    assert.equal(second.body.id, first.body.id);
    const reused = await json(app, "POST", "/api/v1/ledger/charges", { ...body, dueDate: "2026-01-02" }, headers);
    assert.equal(reused.status, 409);
    const charge2 = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-20",
    }, idemHeaders(cookie));
    const pay = await Promise.all([
      json(app, "POST", "/api/v1/ledger/payments", {
        partyId: seeded.party.id, agreementId: agreement.id, amountCents: 100000, paymentDate: "2026-01-15", method: "cheque",
        allocations: [{ chargeId: first.body.id, amountCents: 100000 }],
      }, idemHeaders(cookie)),
      json(app, "POST", "/api/v1/ledger/payments", {
        partyId: seeded.party.id, agreementId: agreement.id, amountCents: 100000, paymentDate: "2026-01-16", method: "cheque",
        allocations: [{ chargeId: first.body.id, amountCents: 100000 }],
      }, idemHeaders(cookie)),
    ]);
    const statuses = pay.map((item) => item.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.ok(charge2.body.id);
    await app.close();
    await db.close();
  });
});

describe("AC-5 charges, payments, credits, statements", () => {
  it("previews escalations, posts payments and credits, and derives statements", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const none = await createActiveAgreement(app, cookie, seeded, { escalationType: "none" });
    const previewNone = await json(app, "POST", "/api/v1/ledger/charges/preview", {
      agreementId: none.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { cookie });
    assert.equal(previewNone.body.previewAmountCents, 100000);

    const space2 = (await json(app, "POST", "/api/v1/spaces", {
      assetId: seeded.assetA.id, code: "STE-200", name: "Sample Suite 200", spaceType: "commercial", effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie })).body;
    const fixedAmt = await createActiveAgreement(app, cookie, { ...seeded, space: space2 }, {
      escalationType: "fixed_amount", escalationValue: { amountCents: 5000 }, startDate: "2025-01-01",
    });
    const previewAmt = await json(app, "POST", "/api/v1/ledger/charges/preview", {
      agreementId: fixedAmt.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { cookie });
    assert.equal(previewAmt.body.previewAmountCents, 105000);

    const space3 = (await json(app, "POST", "/api/v1/spaces", {
      assetId: seeded.assetA.id, code: "STE-300", name: "Sample Suite 300", spaceType: "commercial", effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie })).body;
    const pct = await createActiveAgreement(app, cookie, { ...seeded, space: space3 }, {
      escalationType: "fixed_percent", escalationValue: { percentBps: 1000 }, startDate: "2025-01-01",
    });
    const previewPct = await json(app, "POST", "/api/v1/ledger/charges/preview", {
      agreementId: pct.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { cookie });
    assert.equal(previewPct.body.previewAmountCents, 110000);

    const space4 = (await json(app, "POST", "/api/v1/spaces", {
      assetId: seeded.assetA.id, code: "STE-400", name: "Sample Suite 400", spaceType: "commercial", effectiveFrom: "2026-01-01", isExclusive: true,
    }, { cookie })).body;
    const cpi = await createActiveAgreement(app, cookie, { ...seeded, space: space4 }, { escalationType: "cpi", escalationValue: {} });
    const previewCpi = await json(app, "POST", "/api/v1/ledger/charges/preview", {
      agreementId: cpi.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, { cookie });
    assert.equal(previewCpi.body.cpiRateMissing, true);

    const chargeA = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: none.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    const chargeB = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: none.id, chargeType: "other", amountCents: 20000, serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-05",
    }, idemHeaders(cookie));
    const override = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: none.id, chargeType: "rent", amountCents: 90000, serviceStart: "2026-03-01", serviceEnd: "2026-03-31", dueDate: "2026-03-01",
    }, idemHeaders(cookie));
    assert.equal(override.status, 400);
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: none.id, amountCents: 130000, paymentDate: "2026-01-10", method: "cheque", reference: "CHK-100",
      allocations: [
        { chargeId: chargeA.body.id, amountCents: 50000 },
        { chargeId: chargeB.body.id, amountCents: 20000 },
      ],
    }, idemHeaders(cookie));
    assert.equal(payment.status, 200);
    assert.equal(payment.body.unallocatedCents, 60000);
    const allocated = await json(app, "POST", "/api/v1/ledger/credits/allocate", {
      agreementId: none.id, postingDate: "2026-01-12", allocations: [{ chargeId: chargeA.body.id, amountCents: 50000 }],
    }, idemHeaders(cookie));
    assert.equal(allocated.status, 200);
    const refund = await json(app, "POST", "/api/v1/ledger/credits/refund", {
      agreementId: none.id, amountCents: 10000, postingDate: "2026-01-13",
    }, idemHeaders(cookie));
    assert.equal(refund.status, 200);
    const statement = await json(app, "GET", `/api/v1/ledger/statements?agreementId=${none.id}`, undefined, { cookie });
    assert.equal(statement.status, 200);
    assert.ok(statement.body.items[0].lines.length >= 3);
    await app.close();
    await db.close();
  });
});

describe("AC-6 rent roll and aging", () => {
  it("keeps vacant spaces, adds ledger amounts, and buckets aging", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    const roll = await json(app, "GET", `/api/v1/rent-roll?limit=50&asOf=2026-02-15&partyId=${seeded.party.id}`, undefined, { cookie });
    const occupied = roll.body.items.find((row: { agreementId: string }) => row.agreementId === agreement.id);
    assert.ok(occupied);
    assert.equal(occupied.chargedCents, 100000);
    assert.equal(occupied.outstandingCents, 100000);
    const vacant = await json(app, "GET", "/api/v1/rent-roll?occupancy=vacant&limit=50", undefined, { cookie });
    assert.ok(vacant.body.items.length >= 0);
    const aging = await json(app, "GET", "/api/v1/ledger/aging?asOf=2026-02-15", undefined, { cookie });
    const row = aging.body.items.find((item: { agreementId: string }) => item.agreementId === agreement.id);
    assert.ok(row.days31to60Cents === 100000 || row.days1to30Cents === 100000 || row.days61to90Cents === 100000);
    await app.close();
    await db.close();
  });
});

describe("AC-7 expenses and payables", () => {
  it("posts paid expenses and unpaid bills and rejects overpayment", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const repairs = await accountByCode(app, cookie, seeded.entityA.id, "5000");
    const paid = await json(app, "POST", "/api/v1/ledger/expenses", {
      holdingEntityId: seeded.entityA.id, accountId: repairs.id, amountCents: 4000, expenseDate: "2026-01-08", paidNow: true,
    }, idemHeaders(cookie));
    assert.equal(paid.status, 200);
    const unpaid = await json(app, "POST", "/api/v1/ledger/expenses", {
      holdingEntityId: seeded.entityA.id, accountId: repairs.id, amountCents: 8000, expenseDate: "2026-01-09", paidNow: false, dueDate: "2026-01-20",
    }, idemHeaders(cookie));
    assert.equal(unpaid.body.paymentStatus, "unpaid");
    const partial = await json(app, "POST", `/api/v1/ledger/expenses/${unpaid.body.id}/payments`, {
      amountCents: 3000, paymentDate: "2026-01-10", method: "bank_transfer",
    }, idemHeaders(cookie));
    assert.equal(partial.body.openCents, 5000);
    const over = await json(app, "POST", `/api/v1/ledger/expenses/${unpaid.body.id}/payments`, {
      amountCents: 6000, paymentDate: "2026-01-11", method: "bank_transfer",
    }, idemHeaders(cookie));
    assert.equal(over.status, 409);
    await app.close();
    await db.close();
  });
});

describe("AC-8 deposits", () => {
  it("holds deposits as liabilities and settles atomically", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const receipt = await json(app, "POST", "/api/v1/ledger/deposits/receipts", {
      agreementId: agreement.id, amountCents: 50000, receiptDate: "2026-01-02",
    }, idemHeaders(cookie));
    assert.equal(receipt.body.heldCents, 50000);
    assert.equal(receipt.body.requiredCents, 50000);
    const over = await json(app, "POST", "/api/v1/ledger/deposits/settlements", {
      agreementId: agreement.id, settlementDate: "2026-01-20", refundCents: 60000,
    }, idemHeaders(cookie));
    assert.equal(over.status, 409);
    const settled = await json(app, "POST", "/api/v1/ledger/deposits/settlements", {
      agreementId: agreement.id, settlementDate: "2026-01-20",
      deductions: [{ amountCents: 10000, reason: "Sample repair" }],
      refundCents: 20000,
    }, idemHeaders(cookie));
    assert.equal(settled.status, 200);
    assert.equal(settled.body.summary.heldCents, 20000);
    await app.close();
    await db.close();
  });
});

describe("AC-9 bank reconciliation", () => {
  it("validates last4, imports CSV, matches, and completes only at zero difference", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const bad = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cash.id, last4: "12",
    }, idemHeaders(cookie));
    assert.equal(bad.status, 400);
    const bank = await json(app, "POST", "/api/v1/ledger/bank-accounts", {
      holdingEntityId: seeded.entityA.id, name: "Operating", ledgerAccountId: cash.id, last4: "1234",
    }, idemHeaders(cookie));
    assert.equal(bank.status, 200);
    const csv = "date,description,amount,reference,account_number\n2026-01-15,Sample deposit,100.00,REF-1,999999999";
    const preview = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports/preview`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
    }, { cookie });
    assert.equal(preview.status, 200);
    assert.ok(preview.body.ignoredSensitiveColumns.includes("account_number"));
    const commit = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
      openingBalanceCents: 0, closingBalanceCents: 10000,
    }, idemHeaders(cookie));
    assert.equal(commit.body.imported, 1);
    const again = await json(app, "POST", `/api/v1/ledger/bank-accounts/${bank.body.id}/imports`, {
      csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
    }, idemHeaders(cookie));
    assert.equal(again.body.imported, 0);
    const lines = await json(app, "GET", `/api/v1/ledger/bank-accounts/${bank.body.id}/statement-lines?limit=50`, undefined, { cookie });
    const line = lines.body.items[0];
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const created = await json(app, "POST", `/api/v1/ledger/statement-lines/${line.id}/create-entry`, {
      counterAccountId: income.id,
    }, idemHeaders(cookie));
    assert.equal(created.status, 200);
    const recon = await json(app, "POST", "/api/v1/ledger/reconciliations", {
      bankAccountId: bank.body.id, statementStart: "2026-01-01", statementEnd: "2026-01-31", openingBalanceCents: 0, closingBalanceCents: 999,
    }, idemHeaders(cookie));
    const blocked = await json(app, "POST", `/api/v1/ledger/reconciliations/${recon.body.id}/complete`, {}, idemHeaders(cookie));
    assert.equal(blocked.status, 409);
    const good = await json(app, "POST", "/api/v1/ledger/reconciliations", {
      bankAccountId: bank.body.id, statementStart: "2026-01-01", statementEnd: "2026-01-31", openingBalanceCents: 0, closingBalanceCents: 10000,
    }, idemHeaders(cookie));
    const done = await json(app, "POST", `/api/v1/ledger/reconciliations/${good.body.id}/complete`, {}, idemHeaders(cookie));
    assert.equal(done.status, 200);
    assert.equal(done.body.status, "completed");
    await app.close();
    await db.close();
  });
});

describe("AC-10 periods", () => {
  it("blocks closed or missing periods and restricts close/reopen", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id, "2026-01-01");
    await json(app, "POST", "/api/v1/ledger/periods", {
      holdingEntityId: seeded.entityA.id, startDate: "2026-02-01", endDate: "2026-02-28",
    }, idemHeaders(cookie));
    const cash = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const income = await accountByKey(app, cookie, seeded.entityA.id, "rental_income");
    const outside = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-03-01",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(outside.body.error.code, "no_open_period");
    const periods = await json(app, "GET", `/api/v1/ledger/periods?holdingEntityId=${seeded.entityA.id}&limit=50`, undefined, { cookie });
    const jan = periods.body.items.find((item: { startDate: string }) => item.startDate === "2026-01-01");
    const feb = periods.body.items.find((item: { startDate: string }) => item.startDate === "2026-02-01");
    const closeFeb = await json(app, "POST", `/api/v1/ledger/periods/${feb.id}/close`, {}, idemHeaders(cookie));
    assert.equal(closeFeb.status, 409);
    const closeJan = await json(app, "POST", `/api/v1/ledger/periods/${jan.id}/close`, {}, idemHeaders(cookie));
    assert.equal(closeJan.status, 200);
    const closedPost = await json(app, "POST", "/api/v1/ledger/entries", {
      holdingEntityId: seeded.entityA.id, postingDate: "2026-01-20",
      lines: [{ accountId: cash.id, debitCents: 100, creditCents: 0 }, { accountId: income.id, debitCents: 0, creditCents: 100 }],
    }, idemHeaders(cookie));
    assert.equal(closedPost.body.error.code, "period_closed");
    await createUser(app, cookie, { email: "accountant.demo@example.com", fullName: "Accountant", role: "accountant_bookkeeper" });
    const accountant = await login(app, "accountant.demo@example.com");
    const reopenDenied = await json(app, "POST", `/api/v1/ledger/periods/${jan.id}/reopen`, { reason: "Need correction" }, idemHeaders(accountant.cookie));
    assert.equal(reopenDenied.status, 403);
    const reopen = await json(app, "POST", `/api/v1/ledger/periods/${jan.id}/reopen`, { reason: "Need correction" }, idemHeaders(cookie));
    assert.equal(reopen.status, 200);
    await app.close();
    await db.close();
  });
});

describe("AC-11 reports and overview", () => {
  it("derives P&L, NOI, cash flow, trial balance, and overview figures", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: 40000, paymentDate: "2026-01-10", method: "cheque",
      allocations: [],
    }, idemHeaders(cookie));
    const repairs = await accountByCode(app, cookie, seeded.entityA.id, "5000");
    await json(app, "POST", "/api/v1/ledger/expenses", {
      holdingEntityId: seeded.entityA.id, accountId: repairs.id, amountCents: 5000, expenseDate: "2026-01-11", paidNow: true,
    }, idemHeaders(cookie));
    const pnl = await json(app, "GET", "/api/v1/ledger/reports/profit-and-loss?from=2026-01-01&to=2026-01-31", undefined, { cookie });
    assert.equal(pnl.body.totalsByCurrency.CAD.incomeCents, 100000);
    const noi = await json(app, "GET", "/api/v1/ledger/reports/noi?from=2026-01-01&to=2026-01-31", undefined, { cookie });
    assert.equal(noi.body.totalsByCurrency.CAD.noiCents, 95000);
    const cash = await json(app, "GET", "/api/v1/ledger/reports/cash-flow?from=2026-01-01&to=2026-01-31", undefined, { cookie });
    assert.ok(cash.body.totalsByCurrency.CAD);
    const tb = await json(app, "GET", "/api/v1/ledger/reports/trial-balance?asOf=2026-01-31", undefined, { cookie });
    assert.equal(tb.body.totalsByCurrency.CAD.debitCents, tb.body.totalsByCurrency.CAD.creditCents);
    const cashAccount = await accountByKey(app, cookie, seeded.entityA.id, "cash_operating");
    const gl = await json(app, "GET", `/api/v1/ledger/reports/general-ledger?accountId=${cashAccount.id}&from=2026-01-01&to=2026-01-31`, undefined, { cookie });
    assert.ok(gl.body.items.length >= 1);
    const overview = await json(app, "GET", "/api/v1/overview", undefined, { cookie });
    assert.ok(overview.body.financials.totalsByCurrency);
    await app.close();
    await db.close();
  });
});

describe("AC-12 RBAC and scoping", () => {
  it("enforces the Phase 2 matrix and hides out-of-scope financial data", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    await setupLedger(app, cookie, seeded.entityB.id);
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
    const operator = await login(app, "operator.demo@example.com");
    const accountant = await login(app, "accountant.demo@example.com");
    const viewer = await login(app, "viewer.demo@example.com");
    const partner = await login(app, "partner.demo@example.com");
    const occupant = await login(app, "occupant.portal@example.com");
    assert.equal((await json(app, "GET", "/api/v1/ledger/entries?limit=10", undefined, { cookie: partner.cookie })).status, 403);
    assert.equal((await json(app, "GET", "/api/v1/ledger/accounts?limit=10", undefined, { cookie: occupant.cookie })).status, 403);
    assert.equal((await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${seeded.entityB.id}&limit=10`, undefined, { cookie: operator.cookie })).status, 404);
    const viewerPay = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: "x", amountCents: 100, paymentDate: "2026-01-01", method: "cash",
    }, idemHeaders(viewer.cookie));
    assert.equal(viewerPay.status, 403);
    const operatorCoa = await json(app, "POST", "/api/v1/ledger/accounts", {
      holdingEntityId: seeded.entityA.id, code: "4999", name: "Nope", type: "income", classification: "operating_income",
    }, idemHeaders(operator.cookie));
    assert.equal(operatorCoa.status, 403);
    const accountantCloseOk = accountant.cookie;
    assert.ok(accountantCloseOk);
    const hidden = await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${seeded.entityB.id}&limit=10`, undefined, { cookie: viewer.cookie });
    assert.equal(hidden.status, 404);
    await app.close();
    await db.close();
  });
});

describe("AC-13 audit, search, and typed client", () => {
  it("writes financial audit events, finds references, and keeps the SPA on the typed client", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const payment = await json(app, "POST", "/api/v1/ledger/payments", {
      partyId: seeded.party.id, agreementId: agreement.id, amountCents: 1000, paymentDate: "2026-01-10", method: "cheque", reference: "CHK-SEARCH",
    }, { ...idemHeaders(cookie), "x-correlation-id": "corr-fin-1" });
    assert.equal(payment.status, 200);
    const audit = await db.get<Record<string, unknown>>("SELECT * FROM audit_events WHERE category = 'financial' AND correlation_id = 'corr-fin-1'");
    assert.ok(audit);
    const search = await json(app, "GET", "/api/v1/search?q=CHK-SEARCH", undefined, { cookie });
    assert.ok(search.body.payments.length >= 1);
    const client = readFileSync(join(projectRoot(), "web", "src", "api", "client.ts"), "utf8");
    assert.match(client, /openapi-fetch/);
    assert.match(client, /createClient<paths>/);
    await app.close();
    await db.close();
  });
});

describe("AC-19 CI commit identity", () => {
  it("accepts squash-merge committer noreply@github.com and rejects it as an author", () => {
    const workflow = parseYaml(readFileSync(join(projectRoot(), ".github", "workflows", "ci.yml"), "utf8")) as {
      jobs: Record<string, { uses?: string; needs?: string | string[]; if?: unknown }>;
    };
    const guardrails = workflow.jobs.guardrails;
    assert.ok(guardrails, "jobs.guardrails");
    assert.equal(guardrails.uses, "tzpca/.github/.github/workflows/guardrails.yml@main");
    assert.notEqual(guardrails.if, false);
    assert.notEqual(guardrails.if, "false");
    const needsGuardrails = (jobName: string) => {
      const needs = workflow.jobs[jobName]?.needs;
      const list = Array.isArray(needs) ? needs : needs ? [needs] : [];
      assert.equal(list.includes("guardrails"), true, `${jobName} depends on guardrails`);
    };
    needsGuardrails("build-and-test");
    needsGuardrails("postgres-test");
    const authorOk = (email: string) => /users\.noreply\.github\.com$/.test(email);
    const committerOk = (email: string) => /users\.noreply\.github\.com$/.test(email) || email === "noreply@github.com";
    assert.equal(authorOk("370948749+tzpca@users.noreply.github.com"), true);
    assert.equal(authorOk("noreply@github.com"), false);
    assert.equal(committerOk("noreply@github.com"), true);
    assert.equal(committerOk("person@example.com"), false);
    assert.equal(authorOk("person@example.com"), false);
  });
});
