import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cashFlowMetrics,
  markLedgerInitialized,
  rentRollTermParts,
  reportMetricRows,
  setupLedgerButtonVisible,
} from "../../web/src/format.js";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";
import { accountByCode, createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";

describe("AC-4 cash flow report metrics", () => {
  it("maps cash-flow API totals onto Cash inflow, Cash outflow, and Net cash flow", () => {
    const rows = reportMetricRows({
      netChangeCents: 35000,
      categories: { operating: 35000, deposits: 0, financing_owner: 0, investing_capital: 0, other: 0 },
      entryIds: ["entry-1"],
    });
    assert.deepEqual(rows.map((row) => row.label), ["Cash inflow", "Cash outflow", "Net cash flow"]);
    assert.equal(rows.find((row) => row.key === "netCashFlowCents")?.cents, 35000);

    const withGross = cashFlowMetrics({
      inflowCents: 40000,
      outflowCents: 5000,
      netCashFlowCents: 35000,
      netChangeCents: 35000,
      categories: { operating: 35000 },
    });
    assert.deepEqual(withGross.map((row) => [row.label, row.cents]), [
      ["Cash inflow", 40000],
      ["Cash outflow", 5000],
      ["Net cash flow", 35000],
    ]);
  });

  it("returns inflow, outflow, and net cash flow totals from the cash-flow report", async () => {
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

    const cash = await json(app, "GET", "/api/v1/ledger/reports/cash-flow?from=2026-01-01&to=2026-01-31", undefined, { cookie });
    const totals = cash.body.totalsByCurrency.CAD;
    assert.equal(cash.status, 200);
    assert.equal(totals.inflowCents, 40000);
    assert.equal(totals.outflowCents, 5000);
    assert.equal(totals.netCashFlowCents, 35000);
    assert.equal(totals.netChangeCents, 35000);
    assert.deepEqual(reportMetricRows(totals).map((row) => row.label), ["Cash inflow", "Cash outflow", "Net cash flow"]);
    await app.close();
    await db.close();
  });
});

describe("AC-12 rent roll term nowrap parts", () => {
  it("keeps agreement codes and date ranges as separate one-line values", () => {
    assert.deepEqual(rentRollTermParts("AGR-0001", "2026-06-01", "2027-06-30"), {
      code: "AGR-0001",
      dates: "Jun 1, 2026 → Jun 30, 2027",
    });
    assert.deepEqual(rentRollTermParts("AGR-0002", "2026-01-01", null), {
      code: "AGR-0002",
      dates: "Jan 1, 2026 → open",
    });
    assert.equal(rentRollTermParts(null, "2026-01-01", "2026-12-31"), null);
  });
});

describe("AC-14 ledger setup button visibility", () => {
  it("hides Set up ledger immediately after the selected entity is marked initialized", () => {
    const books = { "entity-a": true, "entity-b": false };
    assert.equal(setupLedgerButtonVisible(true, books, ["entity-a", "entity-b"], "entity-b"), true);
    const afterSetup = markLedgerInitialized(books, "entity-b");
    assert.equal(afterSetup["entity-b"], true);
    assert.equal(setupLedgerButtonVisible(true, afterSetup, ["entity-a", "entity-b"], "entity-b"), false);
    assert.equal(setupLedgerButtonVisible(true, afterSetup, ["entity-a", "entity-b"], ""), false);
    assert.equal(setupLedgerButtonVisible(false, books, ["entity-b"], "entity-b"), false);
  });
});
