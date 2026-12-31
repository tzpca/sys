import { expect, test } from "@playwright/test";
import {
  ASSET_A,
  OPERATOR,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers";
import {
  TRIAGE_SUBTITLE,
  VAULT_SUBTITLE,
  approveCurrentReview,
  continueReview,
  fillExtractedDetails,
  openTriageReview,
  openVault,
  pdfFile,
  selectSuggestedRecord,
  uploadFromDrawer,
  vaultDocumentByTitle,
  waitForTriageFile,
} from "./vault-helpers";

test.describe("AC-15 Manager triage upload, draft, approve, and reject", () => {
  test("files one property document through review and rejects another upload", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    const asset = await findByName<{ id: string; name: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    const approveName = uniqueLabel("qa-ac15-file").replace(/\s+/g, "-") + ".pdf";
    const rejectName = uniqueLabel("qa-ac15-reject").replace(/\s+/g, "-") + ".pdf";
    const title = uniqueLabel("QA Filed Property Note");
    const correctedTitle = `${title} corrected`;

    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();
    await page.getByRole("button", { name: "Documents" }).click();
    await expect(page.getByText("No approved documents have been filed here yet")).toBeVisible();
    await page.getByRole("button", { name: "Upload document" }).click();
    await expect(page.locator(".drawer").getByText(`Will be suggested for: ${ASSET_A}`)).toBeVisible();
    await uploadFromDrawer(page, pdfFile(approveName, approveName));
    await page.locator(".drawer").getByRole("link", { name: "Go to Triage Inbox" }).click();
    await waitForWorkspace(page);

    await expect(page.getByText(TRIAGE_SUBTITLE)).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: approveName })).toBeVisible();
    await waitForTriageFile(page.request, approveName);

    await openVault(page, "vault");
    await expect(page.getByText(VAULT_SUBTITLE)).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: approveName })).toHaveCount(0);
    await expect(page.getByText(correctedTitle)).toHaveCount(0);

    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Documents" }).click();
    await expect(page.getByText(/uploaded file for this property is waiting for review in the Triage Inbox/)).toBeVisible();
    await expect(page.getByRole("link", { name: correctedTitle })).toHaveCount(0);
    await expect(page.getByText(approveName)).toHaveCount(0);

    await openTriageReview(page, approveName);
    await expect(page.getByText("Ready for review")).toBeVisible();
    await fillExtractedDetails(page, {
      title: correctedTitle,
      documentDate: "2026-12-15",
      reference: "NOTE-AC15",
      amountCents: "25000",
    });
    await page.getByRole("button", { name: "Save draft and return to inbox" }).click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Triage Inbox" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: approveName })).toBeVisible();

    await openTriageReview(page, approveName);
    await expect(page.getByLabel("Title")).toHaveValue(correctedTitle);
    await expect(page.getByLabel("Reference")).toHaveValue("NOTE-AC15");
    await continueReview(page);
    await expect(page.getByText("Suggested records are not applied until you select them.")).toBeVisible();
    await selectSuggestedRecord(page, ASSET_A);
    await continueReview(page);
    await page.getByText("File document only", { exact: true }).click();
    await continueReview(page);
    await expect(page.getByText(/File this .+ in the Document Vault/)).toBeVisible();
    await expect(page.getByText("No Ledger entries will be created.")).toBeVisible();
    await approveCurrentReview(page, "Approve and file document");
    await expect(page.getByRole("link", { name: /Document Vault|Open vault|QA Filed/i }).first()).toBeVisible();

    const filed = await vaultDocumentByTitle(page.request, correctedTitle);
    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Documents" }).click();
    await page.getByRole("link", { name: correctedTitle }).click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: correctedTitle })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/vault/documents/${filed.id}`));
    await page.getByRole("link", { name: new RegExp(`asset ${asset.id}|${ASSET_A}`) }).click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();

    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Documents" }).click();
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(rejectName, rejectName));
    await page.locator(".drawer").getByRole("link", { name: "Go to Triage Inbox" }).click();
    await waitForWorkspace(page);
    await waitForTriageFile(page.request, rejectName);
    await openTriageReview(page, rejectName);
    await page.getByRole("button", { name: "Reject" }).click();
    await page.locator(".drawer").getByLabel("Reject reason").fill("Synthetic QA rejection");
    await page.locator(".drawer").getByRole("button", { name: "Review" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Reject" }).click();
    await waitForWorkspace(page);

    await openVault(page, "rejected");
    await expect(page.getByRole("heading", { name: "Rejected files" })).toBeVisible();
    await expect(page.getByText(rejectName)).toBeVisible();
    await openVault(page, "triage");
    await expect(page.getByRole("row").filter({ hasText: rejectName })).toHaveCount(0);
    await openVault(page, "vault");
    await expect(page.getByText(rejectName)).toHaveCount(0);
    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Documents" }).click();
    await expect(page.getByText(rejectName)).toHaveCount(0);
  });
});
