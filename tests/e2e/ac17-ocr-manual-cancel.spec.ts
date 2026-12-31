import { expect, test } from "@playwright/test";
import { OPERATOR, ensureOwnerAdmin, ensureRoleUsers, signIn, uniqueLabel, waitForWorkspace } from "./helpers";
import {
  continueReview,
  fillExtractedDetails,
  journalCount,
  openTriageReview,
  openVault,
  approveCurrentReview,
  pdfFile,
  uploadFromDrawer,
  waitForTriageFile,
} from "./vault-helpers";

test.describe("AC-17 OCR failure, manual filing, cancel, and unapproved drafts", () => {
  test("files a failed extraction manually and leaves cancelled or draft reviews unfiled", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    const manualName = "sample-receipt.pdf";
    await waitForTriageFile(page.request, manualName);
    await openTriageReview(page, manualName);
    await expect(page.getByText("Needs manual entry")).toBeVisible();
    await expect(page.getByRole("button", { name: "Retry text extraction" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Enter details manually" })).toBeVisible();
    const manualSaved = page.waitForResponse(
      (response) => response.url().includes("/api/v1/triage/") && response.request().method() === "PATCH" && response.ok(),
    );
    const manualReloaded = page.waitForResponse(
      (response) =>
        response.request().method() === "GET" &&
        /\/api\/v1\/triage\/[0-9a-f-]+$/i.test(new URL(response.url()).pathname) &&
        response.ok(),
    );
    await page.getByRole("button", { name: "Enter details manually" }).click();
    await manualSaved;
    await manualReloaded;
    await waitForWorkspace(page);
    const manualTitle = uniqueLabel("QA Manual Receipt");
    await expect(page.getByLabel("Title")).toBeVisible();
    await expect(page.getByLabel("Title")).toHaveValue(manualName);
    await expect(page.getByRole("button", { name: "Save draft and return to inbox" })).toBeVisible();
    await fillExtractedDetails(page, {
      title: manualTitle,
      documentDate: "2026-12-15",
      reference: "MANUAL-AC17",
      amountCents: "18000",
    });
    await expect(page.getByLabel("Title")).toHaveValue(manualTitle);
    await continueReview(page);
    await continueReview(page);
    await page.getByText("File document only", { exact: true }).click();
    await continueReview(page);
    await approveCurrentReview(page, "Approve and file document");
    await openVault(page, "vault");
    await expect(page.getByRole("link", { name: manualTitle })).toBeVisible();

    const cancelName = uniqueLabel("qa-ac17-cancel").replace(/\s+/g, "-") + ".pdf";
    const draftName = uniqueLabel("qa-ac17-draft").replace(/\s+/g, "-") + ".pdf";
    await openVault(page, "triage");
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(cancelName, cancelName));
    await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
    await waitForTriageFile(page.request, cancelName);

    const vaultBefore = await page.request.get("/api/v1/vault/documents?limit=200");
    const vaultTotalBefore = ((await vaultBefore.json()) as { total: number }).total;
    const journalBefore = await journalCount(page.request);

    await openTriageReview(page, cancelName);
    await fillExtractedDetails(page, { title: uniqueLabel("QA Cancelled Review") });
    await continueReview(page);
    await continueReview(page);
    await page.getByText("File document only", { exact: true }).click();
    await continueReview(page);
    await page.getByRole("link", { name: "Triage Inbox" }).click();
    await waitForWorkspace(page);

    await openVault(page, "triage");
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(draftName, draftName));
    await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
    await waitForTriageFile(page.request, draftName);
    await openTriageReview(page, draftName);
    const draftTitle = uniqueLabel("QA Unapproved Draft");
    await fillExtractedDetails(page, { title: draftTitle, reference: "DRAFT-AC17" });
    await page.getByRole("button", { name: "Save draft and return to inbox" }).click();
    await waitForWorkspace(page);

    const vaultAfter = await page.request.get("/api/v1/vault/documents?limit=200");
    expect(((await vaultAfter.json()) as { total: number }).total).toBe(vaultTotalBefore);
    expect(await journalCount(page.request)).toBe(journalBefore);
    await openVault(page, "vault");
    await expect(page.getByText(draftTitle)).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: cancelName })).toHaveCount(0);
  });
});
