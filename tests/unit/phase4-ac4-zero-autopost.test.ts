import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";
import { chequeText, receiptText, uploadDocument } from "./phase4-helpers.js";

describe("Phase 4 AC-4 zero auto-post invariant", () => {
  it("upload, scan, and reject never change payments, expenses, leases, COIs, or dashboard totals", async () => {
    const { app, db } = await createTestApp();
    try {
      const { property, space, tenant } = await seedMinimal(app);
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 125000,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          cois: [{ insurer: "Example Mutual", policyRef: "POL-100", expiryDate: "2026-11-15" }],
        })
      ).body;
      await json(app, "POST", "/api/v1/payments", {
        leaseId: lease.id,
        expectedAmountCents: 125000,
        receivedAmountCents: 0,
        dueDate: "2026-02-01",
        method: "cheque",
        status: "expected",
      });
      await json(app, "POST", "/api/v1/expenses", {
        scopeType: "property",
        scopeId: property.id,
        category: "utilities",
        classification: "operating",
        frequency: "one_off",
        amountCents: 18000,
        incurredDate: "2026-02-12",
      });

      const before = await snapshot(app, lease.id);
      const cheque = await uploadDocument(app, {
        fileName: "cheque.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from(chequeText(), "utf8").toString("base64"),
        category: "cheque",
        autoScan: true,
      });
      assert.equal(cheque.status, 201);
      assert.equal(cheque.body.reviewItem.status, "pending");

      const receipt = await uploadDocument(app, {
        fileName: "receipt.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from(receiptText(), "utf8").toString("base64"),
        category: "receipt",
      });
      const scanned = await json(app, "POST", `/api/v1/documents/${receipt.body.id}/scan`, {});
      assert.equal(scanned.status, 201);
      assert.equal(scanned.body.status, "pending");

      const afterScan = await snapshot(app, lease.id);
      assert.deepEqual(afterScan, before);

      const rejected = await json(app, "POST", `/api/v1/review-queue/${scanned.body.id}/reject`);
      assert.equal(rejected.status, 200);
      assert.equal(rejected.body.status, "rejected");
      const afterReject = await snapshot(app, lease.id);
      assert.deepEqual(afterReject, before);
    } finally {
      await app.close();
      db.close();
    }
  });
});

async function snapshot(app: Parameters<typeof json>[0], leaseId: string) {
  const payments = await json(app, "GET", "/api/v1/payments");
  const expenses = await json(app, "GET", "/api/v1/expenses");
  const lease = await json(app, "GET", `/api/v1/leases/${leaseId}`);
  const dashboard = await json(app, "GET", "/api/v1/dashboard");
  return {
    payments: payments.body,
    expenses: expenses.body,
    lease: lease.body,
    dashboard: {
      receivedRentCents: dashboard.body.receivedRentCents,
      totalExpensesCents: dashboard.body.totalExpensesCents,
      noiCents: dashboard.body.noiCents,
    },
  };
}
