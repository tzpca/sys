import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LocalHeuristicOcrAdapter, moneyToCents } from "../../src/ocr/local.js";
import type { OcrAdapter } from "../../src/ocr/adapter.js";
import { createOcrAdapter } from "../../src/ocr/index.js";
import { createTestApp, json } from "./helpers.js";
import { chequeText, leaseText, pdfWithFlateText, pdfWithText, pngWithText, receiptText, uploadDocument } from "./phase4-helpers.js";

describe("Phase 4 AC-3 OCR adapter and field extraction", () => {
  it("extracts structured integer-cent fields from text, PDF, and PNG metadata", async () => {
    const ocr = new LocalHeuristicOcrAdapter();
    assert.equal(moneyToCents("1,250.00"), 125000);
    assert.equal(moneyToCents("$180.00"), 18000);

    const cheque = await ocr.extract({
      bytes: Buffer.from(chequeText(), "utf8"),
      mimeType: "text/plain",
      category: "cheque",
    });
    assert.equal(cheque.suggestedAction, "post_payment");
    assert.equal(cheque.fields.payer, "Example Logistics Inc");
    assert.equal(cheque.fields.date, "2026-02-03");
    assert.equal(cheque.fields.amountCents, 125000);
    assert.equal(cheque.fields.chequeNumber, "CHQ-3001");
    assert.equal(cheque.fields.memo, "February rent");

    const receipt = await ocr.extract({
      bytes: Buffer.from(receiptText(), "utf8"),
      mimeType: "text/plain",
      category: "receipt",
    });
    assert.equal(receipt.suggestedAction, "create_expense");
    assert.equal(receipt.fields.vendorName, "Example Power");
    assert.equal(receipt.fields.date, "2026-02-12");
    assert.equal(receipt.fields.totalCents, 18000);
    assert.equal(receipt.fields.taxCents, 2340);
    assert.equal(receipt.fields.categoryHint, "utilities");

    const invoice = await ocr.extract({
      bytes: pdfWithText("Vendor: Example Power"),
      mimeType: "application/pdf",
      category: "invoice",
    });
    assert.equal(invoice.suggestedAction, "create_expense");
    assert.match(invoice.rawText, /Example Power/);

    const lease = await ocr.extract({
      bytes: pngWithText(leaseText()),
      mimeType: "image/png",
      category: "coi",
    });
    assert.equal(lease.suggestedAction, "update_lease_coi");
    assert.equal(lease.fields.startDate, "2026-01-01");
    assert.equal(lease.fields.expiryDate, "2026-12-31");
    assert.equal(lease.fields.noticeDays, 60);
    assert.equal(lease.fields.insurerName, "Example Mutual");
    assert.equal(lease.fields.policyNumber, "POL-300");
    assert.equal(lease.fields.monthlyRentCents, 125000);

    const flate = await ocr.extract({
      bytes: pdfWithFlateText("Vendor: Example Power Total: 10.00"),
      mimeType: "application/pdf",
      category: "receipt",
    });
    assert.match(flate.rawText, /Example Power/);

    const blankImage = await ocr.extract({
      bytes: pngWithText(""),
      mimeType: "image/jpeg",
      category: "cheque",
    });
    assert.deepEqual(blankImage.fields, {});
    assert.ok(blankImage.confidence < 0.3);
    assert.throws(() => createOcrAdapter({ SYS_OCR_DRIVER: "cloud" }));
  });

  it("swaps a custom OcrAdapter through dependency injection", async () => {
    const ocr: OcrAdapter = {
      name: "fixture-ocr",
      extract() {
        return {
          rawText: "fixture",
          fields: { payer: "Fixture Payer", amountCents: 5000 },
          suggestedAction: "post_payment",
          confidence: 0.99,
        };
      },
    };
    const { app, db } = await createTestApp({ ocr });
    try {
      const created = await uploadDocument(app, {
        fileName: "cheque.txt",
        mimeType: "text/plain",
        contentBase64: Buffer.from("ignored", "utf8").toString("base64"),
        category: "cheque",
      });
      const scanned = await json(app, "POST", `/api/v1/documents/${created.body.id}/scan`, {});
      assert.equal(scanned.status, 201);
      assert.equal(scanned.body.providerName, "fixture-ocr");
      assert.equal(scanned.body.extractedFields.payer, "Fixture Payer");
      assert.equal(scanned.body.status, "pending");
    } finally {
      await app.close();
      db.close();
    }
  });
});
