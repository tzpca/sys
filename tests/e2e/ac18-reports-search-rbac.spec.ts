import { expect, test } from "@playwright/test";
import {
  OWNER,
  VIEWER,
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  ensureOwnerAdmin,
  ensureRoleUsers,
  signIn,
  waitForWorkspace,
} from "./helpers.js";
import {
  chequeReference,
  firstChargeId,
  openLedger,
  openLedgerTab,
  openPeriodDate,
  postChargeFromPreview,
  setupLedger,
} from "./ledger-helpers.js";

test("AC-18 rent roll, aging, reports, overview, search, RBAC, and viewports", async ({ page }) => {
  await setupLedger(page);
  await postChargeFromPreview(page, { chargeType: "rent" });
  await postChargeFromPreview(page, {
    chargeType: "parking",
    overrideCents: "500.00",
    overrideReason: "Synthetic parking for aging",
  });

  const cheque = chequeReference();
  const rentId = await firstChargeId(page, "rent");
  const date = await openPeriodDate(page);
  await openLedger(page);
  await page.getByRole("button", { name: "Log Payment" }).click();
  const paymentDrawer = page.locator(".drawer");
  await paymentDrawer.getByLabel("Amount (CAD)").fill("2500.00");
  await paymentDrawer.getByLabel("Date").fill(date);
  await paymentDrawer.getByLabel("Reference / cheque number").fill(cheque);
  await paymentDrawer.getByLabel(/Allocate to Rent/i).last().fill("2500.00");
  await paymentDrawer.getByRole("button", { name: "Review" }).click();
  await paymentDrawer.getByRole("button", { name: "Post" }).click();
  await expect(paymentDrawer).toBeHidden();

  await page.goto("/agreements");
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Live Rent Roll" }).click();
  await page.getByRole("button", { name: "Columns" }).click();
  await page.getByLabel("Charged").check();
  await page.getByLabel("Paid").check();
  await page.getByLabel("Overdue").check();
  await expect(page.getByRole("columnheader", { name: "Charged" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Paid" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Outstanding" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Overdue" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Deposit held" })).toBeVisible();
  await expect(page.getByRole("cell", { name: /vacant/i }).first()).toBeVisible();
  await expect(page.getByText("STE-100")).toBeVisible();
  const chargedLink = page.getByRole("link", { name: /CAD / }).first();
  await chargedLink.click();
  await waitForWorkspace(page);

  await openLedgerTab(page, "Aging");
  for (const bucket of ["Current", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"]) {
    await expect(page.getByRole("columnheader", { name: bucket })).toBeVisible();
  }
  await expect(page.getByRole("columnheader", { name: /Unapplied credit/i })).toBeVisible();

  await openLedgerTab(page, "Reports");
  for (const report of ["Profit & Loss", "NOI", "Cash flow", "Trial balance"]) {
    await page.getByRole("button", { name: report, exact: true }).click();
    await waitForWorkspace(page);
    const drill = page.locator('a[href*="/ledger/entries/"]').first();
    await expect(drill).toBeVisible();
    await drill.click();
    await waitForWorkspace(page);
    await expect(page).toHaveURL(/\/ledger\/entries\//);
    await openLedgerTab(page, "Reports");
  }
  await page.getByRole("button", { name: "Trial balance", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Debit" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Credit" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Debit" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Credit" })).toBeVisible();

  await page.goto("/");
  await waitForWorkspace(page);
  await expect(page.getByText(/Charged this month/i)).toBeVisible();
  await expect(page.getByText(/Collected this month/i)).toBeVisible();
  await expect(page.getByText(/Outstanding receivables/i)).toBeVisible();
  await expect(page.getByText(/Overdue receivables/i)).toBeVisible();
  await expect(page.getByText(/Deposits held/i)).toBeVisible();
  await expect(page.getByText(/NOI year-to-date/i)).toBeVisible();

  await page.keyboard.press("Control+K");
  await page.getByLabel("Search records").fill(cheque);
  await expect(page.getByText(cheque)).toBeVisible();
  await page.keyboard.press("Escape");

  await ensureRoleUsers(page);
  await signIn(page, VIEWER.email, VIEWER.password);
  await openLedger(page);
  await expect(page.getByRole("button", { name: "Post Charge" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log Payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record Expense" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set up ledger" })).toHaveCount(0);
  await page.keyboard.press("Control+K");
  await expect(page.getByRole("button", { name: "Log Payment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Post Charge" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record Expense" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await signIn(page, OWNER.email, OWNER.password);
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`AC-18 ${viewport.width}x${viewport.height} ledger screens have no runtime errors or overflow`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await ensureOwnerAdmin(page);
    const guards = attachRuntimeGuards(page);
    await setupLedger(page);

    const paths = ["/", "/ledger", "/agreements"];
    for (const path of paths) {
      await page.goto(path);
      await waitForWorkspace(page);
      if (path === "/ledger") {
        for (const tab of ["Journal", "Receivables", "Aging", "Reports", "Bank Reconciliation", "Periods"]) {
          await page.getByRole("button", { name: tab, exact: true }).click();
          await waitForWorkspace(page);
          await assertNoHorizontalOverflow(page);
        }
      }
      if (path === "/agreements") {
        await page.getByRole("button", { name: "Live Rent Roll" }).click();
        await waitForWorkspace(page);
      }
      await assertNoHorizontalOverflow(page);
    }

    expect(guards.consoleErrors, guards.consoleErrors.join("\n")).toEqual([]);
    expect(guards.pageErrors, guards.pageErrors.join("\n")).toEqual([]);
    expect(guards.failedRequests, guards.failedRequests.join("\n")).toEqual([]);
  });
}
