import { expect, test } from "@playwright/test";
import {
  OPERATOR,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  signIn,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers";
import {
  addUtcDays,
  approveCurrentReview,
  continueReview,
  fillExtractedDetails,
  openOperations,
  openTriageReview,
  pdfFile,
  uploadFromDrawer,
  utcToday,
  waitForTriageFile,
} from "./vault-helpers";

test.describe("AC-19 COI filing, viewer alerts, renewal, and critical dates", () => {
  test("files a COI, shows viewer expiry alerts, renews, and distinguishes date types", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    const fileName = uniqueLabel("qa-ac19-coi").replace(/\s+/g, "-") + ".pdf";
    const title = uniqueLabel("QA Insurance Certificate");
    const policy = uniqueLabel("POLAC19").replace(/\s+/g, "-");
    const expiry = addUtcDays(14);

    await page.goto("/vault");
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(fileName, `${fileName} certificate of insurance`));
    await page.locator(".drawer").getByRole("link", { name: "Go to Triage Inbox" }).click();
    await waitForTriageFile(page.request, fileName);

    await openTriageReview(page, fileName);
    await fillExtractedDetails(page, { title, documentDate: utcToday(), reference: policy });
    await continueReview(page);
    await page.getByLabel("Category").selectOption("coi");
    await continueReview(page);
    await page.getByRole("radio", { name: "Save insurance certificate" }).check();
    await expect(page.getByLabel("Insurer"), "COI filing collects certificate fields").toBeVisible();
    await page.getByLabel("Insurer").fill("Sample Mutual QA");
    await page.getByLabel("Policy number").fill(policy);
    await page.getByLabel("Effective date").fill(utcToday());
    await page.getByLabel("Expiry date").fill(expiry);
    await page.getByLabel("Insured party").selectOption({ label: "Example Occupant Co" });
    await continueReview(page);
    await approveCurrentReview(page, /Approve and file document|Approve/);

    await openOperations(page, "insurance");
    await expect(page.getByRole("listitem").filter({ hasText: "Lease ends ·" }).first()).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Custom date" })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: policy }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: policy })).toBeVisible();

    await signIn(page, VIEWER.email, VIEWER.password);
    await page.goto("/");
    await waitForWorkspace(page);
    await expect(page.getByRole("link", { name: /insurance certificate/i })).toBeVisible();
    await openOperations(page, "insurance");
    await expect(page.getByRole("listitem").filter({ hasText: policy }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Show all/ })).toBeVisible();
    await page.getByRole("button", { name: /Show all/ }).click();
    await expect(page.getByText(/Insurance certificate expires in 14 days/i).first()).toBeVisible();

    await signIn(page, OPERATOR.email, OPERATOR.password);
    await openOperations(page, "insurance");
    await page.getByRole("link", { name: policy }).click();
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Record renewal certificate" }).click();
    const renew = page.locator(".drawer");
    await expect(renew.getByRole("heading", { name: /renew/i })).toBeVisible();
    await renew.getByLabel("Effective date").fill(utcToday());
    await renew.getByLabel("Expiry date").fill(addUtcDays(365));
    await renew.getByRole("button", { name: "Review" }).click();
    await renew.getByRole("button", { name: "Record renewal certificate" }).click();
    await expect(renew).toBeHidden();
    await waitForWorkspace(page);

    await signIn(page, VIEWER.email, VIEWER.password);
    await page.goto("/");
    await waitForWorkspace(page);
    await expect(page.getByText(/Insurance certificate expires in 14 days/i)).toHaveCount(0);
    await openOperations(page, "insurance");
    await expect(page.getByText(/Insurance certificate expires in 14 days/i)).toHaveCount(0);
    await expect(
      page.getByRole("listitem").filter({ hasText: `Insurance certificate expires · ${policy} · ${expiry}` }),
    ).toHaveCount(0);
    await expect(page.getByRole("listitem").filter({ hasText: "Lease ends ·" }).first()).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Custom date" })).toBeVisible();
  });
});
