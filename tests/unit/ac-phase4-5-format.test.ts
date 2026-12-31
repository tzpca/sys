import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatArea,
  formatClauses,
  formatDate,
  formatFrequency,
  formatMoney,
  formatTimestamp,
  inspectionTitle,
  labelFor,
  localToday,
  cashFlowMetrics,
  markLedgerInitialized,
  rentRollTermParts,
  reportMetricLabel,
  reportMetricRows,
  setupLedgerButtonVisible,
  moneyInputError,
  parseMoneyToCents,
  requireMoneyCents,
  roleLabel,
} from "../../web/src/format.js";

describe("AC-1 shared formatters", () => {
  it("formats money with separators, signs, currencies, and missing values", () => {
    assert.equal(formatMoney(150000, "CAD"), "CAD 1,500.00");
    assert.equal(formatMoney(-25000, "CAD"), "-CAD 250.00");
    assert.equal(formatMoney(0, "CAD"), "CAD 0.00");
    assert.equal(formatMoney(null, "CAD"), "—");
    assert.equal(formatMoney(199, "USD"), "USD 1.99");
  });

  it("parses currency input to exact integer cents and rejects invalid values", () => {
    assert.deepEqual(parseMoneyToCents("1500.5"), { cents: 150050 });
    assert.deepEqual(parseMoneyToCents("1,500.00"), { cents: 150000 });
    assert.deepEqual(parseMoneyToCents("CAD 1500.00"), { cents: 150000 });
    assert.deepEqual(parseMoneyToCents("-CAD 250.00"), { cents: -25000 });
    assert.ok("error" in parseMoneyToCents(""));
    assert.ok("error" in parseMoneyToCents("12.345"));
    assert.ok("error" in parseMoneyToCents("abc"));
    assert.equal(moneyInputError("abc"), "Enter a valid currency amount.");
    assert.throws(() => requireMoneyCents("abc"));
  });

  it("returns readable enum, role, area, frequency, and clause labels", () => {
    assert.equal(labelFor("partially_paid"), "Partially paid");
    assert.equal(labelFor("move_in"), "Move-in inspection");
    assert.equal(inspectionTitle("move_in"), "Move-in inspection");
    assert.equal(reportMetricLabel("noiCents"), "Net operating income");
    assert.equal(reportMetricLabel("operatingIncomeCents"), "Income");
    assert.equal(reportMetricLabel("inflowCents"), "Cash inflow");
    assert.equal(reportMetricLabel("outflowCents"), "Cash outflow");
    assert.equal(reportMetricLabel("netCashFlowCents"), "Net cash flow");
    assert.equal(reportMetricLabel("netChangeCents"), "Net cash flow");
    assert.equal(roleLabel("operator_manager"), "Operator / Manager");
    assert.equal(roleLabel("accountant_bookkeeper"), "Accountant / Bookkeeper");
    assert.equal(formatArea(20600), "20,600 sq ft");
    assert.equal(formatFrequency("monthly", 2), "Every 2 months");
    assert.deepEqual(formatClauses({ cam: true }), [{ label: "Common area maintenance (CAM)", value: "Yes" }]);
  });

  it("keeps date-only values on the same calendar day and formats timestamps in a zone", () => {
    assert.equal(formatDate("2026-12-31"), "Dec 31, 2026");
    assert.equal(formatDate("2026-01-01"), "Jan 1, 2026");
    const toronto = formatTimestamp("2026-07-01T03:30:00.000Z", "America/Toronto");
    const tokyo = formatTimestamp("2026-07-01T03:30:00.000Z", "Asia/Tokyo");
    assert.match(toronto, /Jun 30, 2026/);
    assert.match(tokyo, /Jul 1, 2026/);
    assert.match(toronto, /E[DS]T/);
    assert.match(tokyo, /JST|GMT\+9/);
    const local = localToday(new Date(2026, 0, 2, 23, 0, 0));
    assert.equal(local, "2026-01-02");
  });
});
