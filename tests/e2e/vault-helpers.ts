import { randomBytes } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { ENTITY_A, findByName, uniqueLabel, waitForWorkspace } from "./helpers";

export const TRIAGE_SUBTITLE =
  "Uploaded files here have not been checked yet. They will not affect your records until someone reviews and approves them.";
export const VAULT_SUBTITLE =
  "Approved documents filed with your properties, tenants, agreements, and financial records.";

export function idempotencyKey(): string {
  return `qa-${randomBytes(8).toString("hex")}`;
}

export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addUtcDays(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function syntheticPdf(marker: string): Buffer {
  const safe = marker.replace(/[^A-Za-z0-9 ._-]/g, " ").slice(0, 60);
  const stream = `BT /F1 12 Tf 20 100 Td (Receipt CAD 250.00 2026-12-15 ${safe}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj
4 0 obj<< /Length ${stream.length} >>stream
${stream}
endstream
endobj
5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj
trailer<< /Size 6 /Root 1 0 R >>
%%EOF
`;
  return Buffer.from(pdf, "utf8");
}

export function pdfFile(name: string, marker = uniqueLabel("QA")): {
  name: string;
  mimeType: string;
  buffer: Buffer;
} {
  return { name, mimeType: "application/pdf", buffer: syntheticPdf(marker) };
}

export async function seededAsset(page: Page): Promise<{ id: string; name: string; holdingEntityId: string }> {
  return findByName(page, "/api/v1/assets?limit=200", "name", "Harbor Sample Campus");
}

export async function seededEntity(page: Page): Promise<{ id: string; legalName: string }> {
  return findByName(page, "/api/v1/entities?limit=200", "legalName", ENTITY_A);
}

export async function waitForWorkspaceReady(page: Page): Promise<void> {
  await waitForWorkspace(page);
}

export async function openVault(page: Page, section?: "triage" | "vault" | "rejected"): Promise<void> {
  await page.goto(section ? `/vault?section=${section}` : "/vault");
  await waitForWorkspace(page);
  await expect(page.getByRole("heading", { name: "Inbox & Vault" })).toBeVisible();
}

export async function openOperations(
  page: Page,
  section?: "work-orders" | "maintenance" | "inspections" | "insurance",
): Promise<void> {
  await page.goto(section ? `/operations?section=${section}` : "/operations");
  await waitForWorkspace(page);
  await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
}

export async function waitForTriageFile(
  request: APIRequestContext,
  fileName: string,
): Promise<{
  id: string;
  extractionState: string;
  reviewState: string;
  version: number;
  selectedCategory: string | null;
}> {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const response = await request.get("/api/v1/triage?limit=200");
    expect(response.ok()).toBeTruthy();
    const body = (await response.json()) as {
      items: Array<{
        id: string;
        fileName: string;
        extractionState: string;
        reviewState: string;
        version: number;
        selectedCategory: string | null;
      }>;
    };
    const match = body.items.find((item) => item.fileName === fileName);
    if (match && match.extractionState !== "queued" && match.extractionState !== "processing") {
      return match;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`triage file ${fileName} did not finish extraction`);
}

export async function uploadViaApi(
  request: APIRequestContext,
  options: {
    holdingEntityId: string;
    fileName: string;
    marker?: string;
    category?: string;
    suggestedTarget?: { targetType: string; targetId: string; label?: string };
  },
): Promise<{ id: string; version: number; duplicates: unknown[] }> {
  const response = await request.post("/api/v1/triage", {
    headers: { "Idempotency-Key": idempotencyKey() },
    data: {
      holdingEntityId: options.holdingEntityId,
      fileName: options.fileName,
      contentBase64: syntheticPdf(options.marker ?? options.fileName).toString("base64"),
      category: options.category,
      suggestedTarget: options.suggestedTarget,
    },
  });
  expect(response.status(), `upload ${options.fileName}`).toBe(201);
  const body = (await response.json()) as { id: string; version: number; duplicates?: unknown[] };
  await waitForTriageFile(request, options.fileName);
  return { id: body.id, version: body.version, duplicates: body.duplicates ?? [] };
}

export async function chooseHoldingEntity(page: Page, name = ENTITY_A): Promise<void> {
  const drawer = page.locator(".drawer");
  const select = drawer.getByLabel("Holding Entity");
  await expect(select).toBeVisible();
  const current = await select.inputValue();
  if (!current) {
    await select.selectOption({ label: name });
  }
}

export async function uploadFromDrawer(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  const drawer = page.locator(".drawer");
  await expect(drawer.getByRole("heading", { name: "Upload document" })).toBeVisible();
  await expect(drawer.getByText("Accepted files: PDF, PNG, JPEG, and WebP. Maximum size 10 MiB.")).toBeVisible();
  await chooseHoldingEntity(page);
  await drawer.locator('input[type="file"]').setInputFiles(file);
  await expect(drawer.getByText(new RegExp(`${file.name}: Uploaded`))).toBeVisible();
}

export async function openTriageReview(page: Page, fileName: string): Promise<void> {
  await openVault(page, "triage");
  const row = page.getByRole("row").filter({ hasText: fileName });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "Review this file" }).click();
  await waitForWorkspace(page);
  await expect(page.getByRole("heading", { name: "Review uploaded file" })).toBeVisible();
}

export async function fillExtractedDetails(
  page: Page,
  details: { title: string; documentDate?: string; reference?: string; amountCents?: string },
): Promise<void> {
  const title = page.getByLabel("Title");
  await expect(title).toBeVisible();
  await expect(async () => {
    await title.fill(details.title);
    await expect(title).toHaveValue(details.title);
  }).toPass();
  if (details.documentDate) {
    await page.getByLabel("Document date").fill(details.documentDate);
  }
  if (details.reference) {
    await page.getByLabel("Reference").fill(details.reference);
  }
  if (details.amountCents) {
    const cents = Number(details.amountCents);
    await page.getByLabel("Amount (CAD)").fill(`${Math.trunc(cents / 100)}.${String(Math.abs(cents % 100)).padStart(2, "0")}`);
  }
}

export async function continueReview(page: Page): Promise<void> {
  const preview = page.getByRole("button", { name: "Preview approval" });
  if (await preview.isVisible()) {
    await preview.click();
    return;
  }
  await page.getByRole("button", { name: "Continue" }).click();
}

export async function selectSuggestedRecord(page: Page, label: string): Promise<void> {
  const suggestion = page.getByText(label, { exact: false }).first();
  await expect(suggestion).toBeVisible();
  await page.getByRole("button", { name: "Select" }).click();
}

export async function approveCurrentReview(page: Page, buttonName: RegExp | string): Promise<void> {
  await page.getByRole("button", { name: buttonName }).click();
  await expect(page.getByText(/Unrecognized key|invalid_input|duplicate_file|This file was changed/i)).toHaveCount(0);
  await expect(page.getByText("Approved and filed")).toBeVisible();
}

export async function vaultDocumentByTitle(
  request: APIRequestContext,
  title: string,
): Promise<{ id: string; title: string; category: string }> {
  const response = await request.get("/api/v1/vault/documents?limit=200");
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { items: Array<{ id: string; title: string; category: string }> };
  const match = body.items.find((item) => item.title === title);
  expect(match, `vault document ${title}`).toBeTruthy();
  return match!;
}

export async function journalCount(request: APIRequestContext): Promise<number> {
  const response = await request.get("/api/v1/ledger/entries?limit=200");
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { total: number }).total;
}

export async function assertNoPendingDocumentsPattern(page: Page): Promise<void> {
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/Documents\s*\(\s*\d+\s*pending\s*\)/i);
}
