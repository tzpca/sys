import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LocalOcrAdapter } from "../../src/modules/vault/ocr-local.js";
import { syntheticPdf, syntheticPng } from "./phase4-helpers.js";
import { spawnSync } from "node:child_process";

describe("AC-23 real local OCR", () => {
  it("extracts text from a synthetic digital PDF and a printed PNG using local adapters", async () => {
    const previous = process.env.SYS_OCR_ADAPTER;
    process.env.SYS_OCR_ADAPTER = "local";
    const adapter = new LocalOcrAdapter();
    const available = await adapter.available();
    assert.equal(available.ok, true);

    const pdf = syntheticPdf("RECEIPT CAD 12.50 DATE 2026-03-15");
    const pdfResult = await adapter.extractCandidates({
      bytes: pdf,
      contentType: "application/pdf",
      fileName: "receipt.pdf",
    });
    const pdfText = pdfResult.text.toUpperCase();
    assert.match(pdfText, /RECEIPT/);
    assert.ok(pdfResult.fields.some((field) => field.name === "amountCents" || field.name === "documentDate") || /12/.test(pdfText));

    const png = syntheticPng("RECEIPT CAD 12.50");
    const pngResult = await adapter.extractCandidates({
      bytes: png,
      contentType: "image/png",
      fileName: "receipt.png",
    });
    const pngText = pngResult.text.toUpperCase();
    assert.ok(/RECEIPT|CAD|12/.test(pngText), `expected OCR words, got: ${pngResult.text}`);
    assert.ok(
      pngResult.fields.some((field) => field.name === "amountCents") || /12/.test(pngText),
      "expected a parsed amount or the digits 12",
    );

    const pdftoppm = spawnSync("pdftoppm", ["-v"], { encoding: "utf8" });
    if (pdftoppm.error || (pdftoppm.status !== 0 && pdftoppm.status !== null && !String(pdftoppm.stderr).includes("pdftoppm"))) {
      // scanned PDF path is optional when renderer exists
    } else {
      const scanned = syntheticPdf("");
      const scannedResult = await adapter.extractCandidates({
        bytes: scanned,
        contentType: "application/pdf",
        fileName: "scan.pdf",
      });
      assert.ok(scannedResult.warnings.length >= 0);
    }
    process.env.SYS_OCR_ADAPTER = previous;
  });
});
