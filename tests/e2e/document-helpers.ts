import { expect, type Page } from "@playwright/test";
import { gotoHash } from "./helpers.ts";

export const MINI_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export const MINI_PDF = Buffer.from(`%PDF-1.1
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>endobj
4 0 obj<< /Length 44 >>stream
BT /F1 12 Tf 20 100 Td (QA PDF) Tj ET
endstream
endobj
trailer<< /Root 1 0 R >>
%%EOF
`);

export type UploadFile = {
  name: string;
  mimeType: string;
  buffer: Buffer;
};

export async function openDocumentsFromNav(page: Page): Promise<void> {
  await gotoHash(page, "#/dashboard");
  await page.getByRole("link", { name: /Documents/ }).click();
  await expect(page).toHaveURL(/#\/documents/);
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Intake Review Queue" })).toBeVisible();
  await page.locator("#document-list").waitFor();
}

export async function openDocuments(page: Page): Promise<void> {
  await gotoHash(page, "#/documents");
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Intake Review Queue" })).toBeVisible();
  await page.locator("#document-list").waitFor();
}

export function documentRow(page: Page, title: string) {
  return page.locator("#document-list article").filter({ hasText: title });
}

export async function uploadDocument(
  page: Page,
  options: {
    file: UploadFile;
    category: string;
    title: string;
    notes?: string;
    scan?: boolean;
    attachType?: string;
    attachTargetLabel?: string;
  },
): Promise<void> {
  await page.locator("#document-file").setInputFiles(options.file);
  await page.locator("#document-category").selectOption(options.category);
  await page.locator("#document-title").fill(options.title);
  if (options.notes) {
    await page.locator("#document-notes").fill(options.notes);
  }
  if (options.attachType && options.attachTargetLabel) {
    await page.locator("#document-attach-type").selectOption(options.attachType);
    await expect(page.locator("#document-attach-target")).toContainText(options.attachTargetLabel);
    await page.locator("#document-attach-target").selectOption({ label: options.attachTargetLabel });
  }
  if (options.scan) {
    await page.locator("#document-scan").check();
  } else {
    await page.locator("#document-scan").uncheck();
  }
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/documents") &&
        response.request().method() === "POST" &&
        response.ok(),
    ),
    page.getByRole("button", { name: "Upload", exact: true }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await expect(documentRow(page, options.title)).toBeVisible();
}

export async function searchDocuments(page: Page, query: string): Promise<void> {
  await page.locator("#document-search").fill(query);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/documents") &&
        response.request().method() === "GET" &&
        response.ok(),
    ),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
}

export async function filterDocuments(
  page: Page,
  options: { query?: string; category?: string; targetType?: string; targetLabel?: string },
): Promise<void> {
  await page.locator("#document-search").fill(options.query ?? "");
  await page.locator("#document-filter-category").selectOption(options.category ?? "");
  await page.locator("#document-filter-type").selectOption(options.targetType ?? "");
  if (options.targetType && options.targetLabel) {
    await expect(page.locator("#document-filter-target")).toContainText(options.targetLabel);
    await page.locator("#document-filter-target").selectOption({ label: options.targetLabel });
  }
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/documents") &&
        response.request().method() === "GET" &&
        response.ok(),
    ),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
}

export async function attachDocument(
  page: Page,
  title: string,
  targetType: string,
  targetLabel: string,
): Promise<void> {
  await documentRow(page, title).getByRole("button", { name: "Attach" }).click();
  await expect(page.locator("#document-detail").getByRole("heading", { name: "Attach" })).toBeVisible();
  await page.locator("#attach-type").selectOption(targetType);
  await expect(page.locator("#attach-target")).toContainText(targetLabel);
  await page.locator("#attach-target").selectOption({ label: targetLabel });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/links") &&
        response.request().method() === "POST" &&
        response.ok(),
    ),
    page.locator("#document-detail").getByRole("button", { name: "Attach" }).click(),
  ]);
  await expect(documentRow(page, title)).toBeVisible();
}

export async function scanDocument(page: Page, title: string): Promise<void> {
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/scan") &&
        response.request().method() === "POST" &&
        response.ok(),
    ),
    documentRow(page, title).getByRole("button", { name: "Scan (OCR)" }).click(),
  ]);
  await expect(page.getByRole("heading", { name: "Intake Review Queue" })).toBeVisible();
}

export async function openReviewItem(page: Page, title: string): Promise<void> {
  await page.getByRole("row", { name: new RegExp(title) }).click();
  await expect(page.getByRole("heading", { name: "Review & Confirm" })).toBeVisible();
  await expect(page.locator(".review-detail .document-preview")).toBeVisible();
}

export async function filterReviewStatus(page: Page, status: string): Promise<void> {
  await page.locator("#review-status-filter").selectOption(status);
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/review-queue") &&
        response.request().method() === "GET" &&
        response.ok(),
    ),
    page.locator(".review-queue").getByRole("button", { name: "Apply" }).click(),
  ]);
}

export async function dashboardSnapshot(page: Page): Promise<{
  expected: string;
  received: string;
  expenses: string;
  noi: string;
  cash: string;
}> {
  await gotoHash(page, "#/dashboard");
  const results = page.locator("#dashboard-results");
  await expect(results.getByRole("heading", { name: "Expected Rent" })).toBeVisible();
  const card = async (name: string) =>
    (await results.getByRole("heading", { name }).locator("xpath=..").innerText()).replace(/\s+/g, " ").trim();
  return {
    expected: await card("Expected Rent"),
    received: await card("Received Rent"),
    expenses: await card("Total Expenses"),
    noi: await card("NOI"),
    cash: await card("Net Cash Flow"),
  };
}

export async function apiJson<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path);
  expect(response.ok(), `${path} ${response.status()}`).toBeTruthy();
  return (await response.json()) as T;
}

export function textFile(name: string, body: string): UploadFile {
  return { name, mimeType: "text/plain", buffer: Buffer.from(body, "utf8") };
}
