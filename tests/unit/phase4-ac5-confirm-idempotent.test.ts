import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTestApp, json, seedMinimal } from "./helpers.js";
import { chequeText, leaseText, receiptText, uploadDocument } from "./phase4-helpers.js";

describe("Phase 4 AC-5 confirmed review actions and idempotency", () => {
  it("posts a payment, creates an expense, updates lease/COI metadata, and rejects duplicate confirms", async () => {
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
          renewalNoticeDays: 30,
          terminationNoticeDays: 30,
          cois: [{ insurer: "Example Mutual", policyRef: "POL-100", expiryDate: "2026-11-15" }],
        })
      ).body;

      const cheque = await uploadDocument(app, {
        fileName: "cheque.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from(chequeText(), "utf8").toString("base64"),
        category: "cheque",
        autoScan: true,
      });
      const paymentConfirm = await json(app, "POST", `/api/v1/review-queue/${cheque.body.reviewItem.id}/confirm`, {
        action: "post_payment",
        fields: {
          leaseId: lease.id,
          amountCents: 125000,
          currency: "CAD",
          receivedDate: "2026-02-03",
          method: "cheque",
          reference: "CHQ-3001",
          payer: "Example Logistics Inc",
        },
      });
      assert.equal(paymentConfirm.status, 200);
      assert.equal(paymentConfirm.body.item.status, "confirmed");
      assert.equal(paymentConfirm.body.appliedRecord.receivedAmountCents, 125000);
      assert.equal(paymentConfirm.body.appliedRecord.status, "paid");
      const chequeDoc = await json(app, "GET", `/api/v1/documents/${cheque.body.id}`);
      assert.ok(chequeDoc.body.attachments.some((link: { targetType: string }) => link.targetType === "payment"));
      const duplicatePayment = await json(app, "POST", `/api/v1/review-queue/${cheque.body.reviewItem.id}/confirm`, {
        action: "post_payment",
        fields: { leaseId: lease.id, amountCents: 125000, receivedDate: "2026-02-03" },
      });
      assert.equal(duplicatePayment.status, 409);
      const payments = await json(app, "GET", `/api/v1/payments?leaseId=${lease.id}`);
      assert.equal(payments.body.length, 1);

      const receipt = await uploadDocument(app, {
        fileName: "receipt.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from(receiptText(), "utf8").toString("base64"),
        category: "receipt",
        autoScan: true,
      });
      const beforeDash = await json(app, "GET", "/api/v1/dashboard");
      const expenseConfirm = await json(app, "POST", `/api/v1/review-queue/${receipt.body.reviewItem.id}/confirm`, {
        action: "create_expense",
        fields: {
          scopeType: "property",
          scopeId: property.id,
          vendorName: "Example Power",
          category: "utilities",
          classification: "operating",
          frequency: "one_off",
          amountCents: 18000,
          currency: "CAD",
          incurredDate: "2026-02-12",
          taxCents: 2340,
        },
      });
      assert.equal(expenseConfirm.status, 200);
      assert.equal(expenseConfirm.body.appliedRecord.amountCents, 18000);
      const afterDash = await json(app, "GET", "/api/v1/dashboard");
      assert.equal(afterDash.body.totalExpensesCents, beforeDash.body.totalExpensesCents + 18000);
      const receiptDoc = await json(app, "GET", `/api/v1/documents/${receipt.body.id}`);
      assert.ok(receiptDoc.body.attachments.some((link: { targetType: string }) => link.targetType === "expense"));

      const coiDoc = await uploadDocument(app, {
        fileName: "coi.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from(leaseText(), "utf8").toString("base64"),
        category: "coi",
        autoScan: true,
      });
      const coiConfirm = await json(app, "POST", `/api/v1/review-queue/${coiDoc.body.reviewItem.id}/confirm`, {
        action: "update_lease_coi",
        fields: {
          leaseId: lease.id,
          monthlyRentCents: 130000,
          renewalNoticeDays: 60,
          coi: { insurer: "Example Mutual", policyRef: "POL-300", expiryDate: "2027-01-31" },
        },
      });
      assert.equal(coiConfirm.status, 200);
      assert.equal(coiConfirm.body.appliedRecord.monthlyRentCents, 130000);
      assert.ok(coiConfirm.body.appliedRecord.cois.some((row: { policyRef: string }) => row.policyRef === "POL-300"));
      const leaseDoc = await json(app, "GET", `/api/v1/documents/${coiDoc.body.id}`);
      assert.ok(leaseDoc.body.attachments.some((link: { targetType: string; targetId: string }) => link.targetType === "lease" && link.targetId === lease.id));

      const rejectedUpload = await uploadDocument(app, {
        fileName: "other.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from("Vendor: Example Power\nTotal: 10.00", "utf8").toString("base64"),
        category: "other",
        autoScan: true,
      });
      const rejected = await json(app, "POST", `/api/v1/review-queue/${rejectedUpload.body.reviewItem.id}/reject`);
      assert.equal(rejected.status, 200);
      const confirmRejected = await json(app, "POST", `/api/v1/review-queue/${rejectedUpload.body.reviewItem.id}/confirm`, {
        action: "create_expense",
        fields: {
          scopeType: "property",
          scopeId: property.id,
          category: "other",
          classification: "operating",
          frequency: "one_off",
          amountCents: 1000,
          incurredDate: "2026-02-12",
        },
      });
      assert.equal(confirmRejected.status, 409);
    } finally {
      await app.close();
      db.close();
    }
  });
});
