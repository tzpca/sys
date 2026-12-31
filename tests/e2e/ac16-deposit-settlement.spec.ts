import { expect, test } from "@playwright/test";
import { AGREEMENT_A, findByName, waitForWorkspace } from "./helpers.js";
import { firstChargeId, journalEntryCount, openLedgerTab, postChargeFromPreview, setupLedger } from "./ledger-helpers.js";

test("AC-16 receive deposit, settle with deduction application and refund, block exceeding held", async ({ page }) => {
  await setupLedger(page);
  await postChargeFromPreview(page, { chargeType: "rent" });
  const agreement = await findByName<{ id: string; code: string }>(page, "/api/v1/agreements?limit=200", "code", AGREEMENT_A);
  const chargeId = await firstChargeId(page, "rent");

  await page.goto(`/agreements/${agreement.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Deposits", exact: true }).click();
  await expect(page.getByText(/Deposit required|Required/i).first()).toBeVisible();

  await openLedgerTab(page, "Security Deposits");
  await expect(page.getByRole("button", { name: "Receive deposit" })).toBeVisible();
  await page.getByRole("button", { name: "Receive deposit" }).click();
  const depositDrawer = page.locator(".drawer");
  await expect(depositDrawer).toBeVisible();
  await depositDrawer.getByLabel("Amount (CAD)").fill("2500.00");
  await depositDrawer.getByRole("button", { name: "Review" }).click();
  await expect(depositDrawer.getByText(/2100/)).toBeVisible();
  await depositDrawer.getByRole("button", { name: "Cancel" }).click();
  const heldBefore = (await (await page.request.get(`/api/v1/ledger/deposits?agreementId=${agreement.id}`)).json()) as {
    heldCents: number;
  };
  expect(heldBefore.heldCents).toBe(0);

  await page.getByRole("button", { name: "Receive deposit" }).click();
  await depositDrawer.getByLabel("Amount (CAD)").fill("2500.00");
  await depositDrawer.getByRole("button", { name: "Review" }).click();
  await depositDrawer.getByRole("button", { name: "Post" }).click();
  await expect(depositDrawer).toBeHidden();

  const held = (await (await page.request.get(`/api/v1/ledger/deposits?agreementId=${agreement.id}`)).json()) as {
    heldCents: number;
    requiredCents: number;
  };
  expect(held.requiredCents).toBe(250000);
  expect(held.heldCents).toBe(250000);

  await page.goto(`/agreements/${agreement.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Deposits", exact: true }).click();
  await expect(page.getByText(/held/i).first()).toBeVisible();

  await openLedgerTab(page, "Security Deposits");
  await page.getByRole("button", { name: "Settle deposit" }).click();
  const settleDrawer = page.locator(".drawer");
  await expect(settleDrawer.getByRole("heading", { name: /Move-Out & Deposit Settlement/ })).toBeVisible();
  await settleDrawer.getByLabel("Deduction (CAD)").fill("3000.00");
  await settleDrawer.getByLabel("Deduction reason").fill("Synthetic damage deduction exceeding held");
  await settleDrawer.getByRole("button", { name: "Review" }).click();
  await expect(page.getByText(/exceed|held|cannot|blocked|deposit_exceeded|invalid/i).first()).toBeVisible();
  const afterBlocked = (await (await page.request.get(`/api/v1/ledger/deposits?agreementId=${agreement.id}`)).json()) as {
    heldCents: number;
  };
  expect(afterBlocked.heldCents).toBe(250000);
  if (await settleDrawer.isVisible()) {
    await settleDrawer.getByRole("button", { name: "Cancel" }).click();
  }

  await page.getByRole("button", { name: "Settle deposit" }).click();
  await settleDrawer.getByLabel("Apply to charge").selectOption(chargeId);
  await settleDrawer.getByLabel("Application (CAD)").fill("500.00");
  await settleDrawer.getByLabel("Deduction (CAD)").fill("250.00");
  await settleDrawer.getByLabel("Deduction reason").fill("Synthetic carpet deduction");
  await settleDrawer.getByLabel("Refund (CAD)").fill("1750.00");
  await settleDrawer.getByRole("button", { name: "Review" }).click();
  await expect(settleDrawer.getByText(/2100/).first()).toBeVisible();
  await settleDrawer.getByRole("button", { name: "Cancel" }).click();
  const stillHeld = (await (await page.request.get(`/api/v1/ledger/deposits?agreementId=${agreement.id}`)).json()) as {
    heldCents: number;
  };
  expect(stillHeld.heldCents).toBe(250000);

  await page.getByRole("button", { name: "Settle deposit" }).click();
  await settleDrawer.getByLabel("Apply to charge").selectOption(chargeId);
  await settleDrawer.getByLabel("Application (CAD)").fill("500.00");
  await settleDrawer.getByLabel("Deduction (CAD)").fill("250.00");
  await settleDrawer.getByLabel("Deduction reason").fill("Synthetic carpet deduction");
  await settleDrawer.getByLabel("Refund (CAD)").fill("1750.00");
  await settleDrawer.getByRole("button", { name: "Review" }).click();
  await settleDrawer.getByRole("button", { name: "Post" }).click();
  await expect(settleDrawer).toBeHidden();

  const settled = (await (await page.request.get(`/api/v1/ledger/deposits?agreementId=${agreement.id}`)).json()) as {
    heldCents: number;
    history: unknown[];
  };
  expect(settled.heldCents).toBe(0);
  expect(settled.history.length).toBeGreaterThan(1);
  expect(await journalEntryCount(page)).toBeGreaterThan(2);

  await openLedgerTab(page, "Journal");
  await expect(page.getByText(/deposit/i).first()).toBeVisible();
});
