import { expect, test } from "@playwright/test";
import {
  assertDataRequestsAreApiV1,
  assertNoClientErrors,
  monitorPage,
} from "./helpers.ts";
import {
  MINI_PDF,
  MINI_PNG,
  attachDocument,
  documentRow,
  filterDocuments,
  openDocumentsFromNav,
  searchDocuments,
  textFile,
  uploadDocument,
} from "./document-helpers.ts";

const CHEQUE_TITLE = "QA AC6 Cheque";
const RECEIPT_TITLE = "QA AC6 Receipt";
const COI_TITLE = "QA AC6 COI";
const INVOICE_TITLE = "QA AC6 Invoice";
const LEASE_TITLE = "QA AC6 Lease PDF";
const IMAGE_TITLE = "QA AC6 Pixel";
const TEXT_TITLE = "QA AC6 Notes";

test.describe("AC-6 Document Vault UI workflow", () => {
  test("navigates, uploads, searches, previews, downloads, attaches, and detaches", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const monitor = monitorPage(page);

    await openDocumentsFromNav(page);

    const pending = await page.request.get("/api/v1/review-queue?status=pending");
    expect(pending.ok()).toBeTruthy();
    const pendingItems = (await pending.json()) as unknown[];
    expect(pendingItems.length).toBeGreaterThan(0);
    const documentsNav = page.getByRole("link", { name: /Documents/ });
    await expect(documentsNav).toHaveText(`Documents (${pendingItems.length} pending)`);
    await expect(documentsNav).toHaveAccessibleName(`Documents (${pendingItems.length} pending)`);

    await expect(page.getByLabel("Search documents")).toBeVisible();
    await expect(page.locator("#document-filter-category")).toBeVisible();
    await expect(page.locator("#document-filter-type")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Upload" })).toBeVisible();

    await uploadDocument(page, {
      file: textFile(
        "qa-ac6-cheque.txt",
        "Payer: Casey Grower\nDate: 2026-04-02\nAmount: 80.00\nCheque No: CHQ-AC6\nMemo: vault cheque\n",
      ),
      category: "cheque",
      title: CHEQUE_TITLE,
      notes: "Synthetic AC6 cheque vault note",
    });
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("CHEQUE");
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("qa-ac6-cheque.txt");

    await uploadDocument(page, {
      file: textFile(
        "qa-ac6-receipt.txt",
        "Vendor: QA Vault Vendor\nDate: 2026-04-03\nTotal: 25.00\nTax: 1.25\nCategory: other\n",
      ),
      category: "receipt",
      title: RECEIPT_TITLE,
    });
    await expect(documentRow(page, RECEIPT_TITLE)).toContainText("RECEIPT");

    await uploadDocument(page, {
      file: textFile("qa-ac6-coi.txt", "Insurer: QA Vault Mutual\nPolicy: POL-AC6\nExpiry: 2027-01-31\n"),
      category: "coi",
      title: COI_TITLE,
    });
    await expect(documentRow(page, COI_TITLE)).toContainText("COI");

    await uploadDocument(page, {
      file: textFile("qa-ac6-invoice.txt", "Vendor: QA Invoice Vendor\nDate: 2026-04-04\nTotal: 40.00\n"),
      category: "invoice",
      title: INVOICE_TITLE,
    });
    await expect(documentRow(page, INVOICE_TITLE)).toContainText("INVOICE");

    await uploadDocument(page, {
      file: { name: "qa-ac6-lease.pdf", mimeType: "application/pdf", buffer: MINI_PDF },
      category: "lease",
      title: LEASE_TITLE,
    });
    await expect(documentRow(page, LEASE_TITLE)).toContainText("LEASE");

    await uploadDocument(page, {
      file: { name: "qa-ac6-pixel.png", mimeType: "image/png", buffer: MINI_PNG },
      category: "other",
      title: IMAGE_TITLE,
    });
    await expect(documentRow(page, IMAGE_TITLE)).toContainText("OTHER");

    await uploadDocument(page, {
      file: textFile("qa-ac6-notes.txt", "Synthetic vault preview text for AC6.\n"),
      category: "other",
      title: TEXT_TITLE,
      notes: "plain text preview",
    });

    await searchDocuments(page, "QA AC6 Cheque");
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();
    await expect(documentRow(page, RECEIPT_TITLE)).toHaveCount(0);

    await searchDocuments(page, "qa-ac6-receipt.txt");
    await expect(documentRow(page, RECEIPT_TITLE)).toBeVisible();
    await expect(documentRow(page, CHEQUE_TITLE)).toHaveCount(0);

    await searchDocuments(page, "Synthetic AC6 cheque vault note");
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();

    await filterDocuments(page, { category: "coi" });
    await expect(documentRow(page, COI_TITLE)).toBeVisible();
    await expect(documentRow(page, CHEQUE_TITLE)).toHaveCount(0);
    await expect(documentRow(page, RECEIPT_TITLE)).toHaveCount(0);

    await filterDocuments(page, { query: "no-such-vault-document" });
    await expect(page.locator("#document-list")).toContainText("No documents yet.");

    await filterDocuments(page, {});
    await attachDocument(page, CHEQUE_TITLE, "entity", "North Holdings");
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("Entity · North Holdings");

    await attachDocument(page, CHEQUE_TITLE, "property", "Harbor Warehouse");
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("Property · Harbor Warehouse");

    await attachDocument(page, CHEQUE_TITLE, "lease", "Lease · 2025-03-01");
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("Lease · Casey Grower");

    await filterDocuments(page, { targetType: "entity", targetLabel: "North Holdings" });
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();
    await expect(documentRow(page, RECEIPT_TITLE)).toHaveCount(0);

    await filterDocuments(page, { targetType: "property", targetLabel: "Harbor Warehouse" });
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();

    await filterDocuments(page, { targetType: "lease", targetLabel: "Lease · 2025-03-01" });
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();

    await filterDocuments(page, {});
    await documentRow(page, TEXT_TITLE).getByRole("button", { name: "Preview" }).click();
    const textPreview = page.locator("#document-detail .document-preview");
    await expect(textPreview.getByRole("heading", { name: "Preview" })).toBeVisible();
    await expect(textPreview.locator("pre.document-preview-text")).toHaveText(
      "Synthetic vault preview text for AC6.\n",
    );
    await expect(textPreview.locator("img")).toHaveCount(0);
    await expect(textPreview.locator("iframe")).toHaveCount(0);
    const previewBuiltFromDomNodes = await textPreview.evaluate((node) =>
      [...node.childNodes].every((child) => child.nodeType === Node.ELEMENT_NODE || child.nodeType === Node.TEXT_NODE),
    );
    expect(previewBuiltFromDomNodes).toBeTruthy();
    await expect(page.locator("#document-detail")).toContainText("Filename: qa-ac6-notes.txt");

    await documentRow(page, IMAGE_TITLE).getByRole("button", { name: "Preview" }).click();
    const image = page.locator("#document-detail .document-preview img.document-preview-image");
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("src", /\/api\/v1\/documents\/.+\/content$/);

    await documentRow(page, LEASE_TITLE).getByRole("button", { name: "Preview" }).click();
    const frame = page.locator("#document-detail .document-preview iframe.document-preview-frame");
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute("src", /\/api\/v1\/documents\/.+\/content$/);
    await expect(page.locator("#document-detail .document-preview").getByRole("link", { name: "Download" })).toBeVisible();

    const downloadHref = await documentRow(page, TEXT_TITLE).getByRole("link", { name: "Download" }).getAttribute("href");
    expect(downloadHref).toMatch(/\/api\/v1\/documents\/.+\/content\?download=1$/);
    const download = await page.request.get(downloadHref ?? "");
    expect(download.status()).toBe(200);
    expect(download.headers()["content-disposition"] ?? "").toMatch(/^attachment;/i);
    expect(download.headers()["x-content-type-options"]).toBe("nosniff");
    expect(await download.text()).toContain("Synthetic vault preview text for AC6.");

    const chequeRow = documentRow(page, CHEQUE_TITLE);
    await chequeRow
      .locator(".attachment-chip")
      .filter({ hasText: "Entity · North Holdings" })
      .getByRole("button", { name: "Detach" })
      .click();
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();
    await expect(documentRow(page, CHEQUE_TITLE)).not.toContainText("Entity · North Holdings");
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("Property · Harbor Warehouse");

    await documentRow(page, CHEQUE_TITLE)
      .locator(".attachment-chip")
      .filter({ hasText: "Property · Harbor Warehouse" })
      .getByRole("button", { name: "Detach" })
      .click();
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();
    await expect(documentRow(page, CHEQUE_TITLE)).not.toContainText("Property · Harbor Warehouse");

    await documentRow(page, CHEQUE_TITLE)
      .locator(".attachment-chip")
      .filter({ hasText: "Lease · Casey Grower" })
      .getByRole("button", { name: "Detach" })
      .click();
    await expect(documentRow(page, CHEQUE_TITLE)).toBeVisible();
    await expect(documentRow(page, CHEQUE_TITLE)).not.toContainText("Lease · Casey Grower");
    await expect(documentRow(page, CHEQUE_TITLE).getByRole("button", { name: "Detach" })).toHaveCount(0);

    assertDataRequestsAreApiV1(monitor);
    assertNoClientErrors(monitor);
  });

  test("shows a text error for an unsupported upload", async ({ page }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(String(error));
    });

    await openDocumentsFromNav(page);
    await page.locator("#document-file").setInputFiles({
      name: "qa-ac6-unsupported.exe",
      mimeType: "application/x-msdownload",
      buffer: Buffer.from("MZ synthetic unsupported payload"),
    });
    await page.locator("#document-category").selectOption("other");
    await page.locator("#document-title").fill("QA AC6 Unsupported");
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText(
      "mimeType must be one of: image/png, image/jpeg, image/webp, application/pdf, text/plain",
    );
    await expect(documentRow(page, "QA AC6 Unsupported")).toHaveCount(0);
    expect(pageErrors, "page errors").toEqual([]);
  });
});
