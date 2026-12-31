import { expect, test } from "@playwright/test";
import { waitForWorkspace } from "./helpers.js";
import {
  chequeReference,
  fillChargeDetails,
  firstChargeId,
  journalEntryCount,
  openLedger,
  openLedgerTab,
  openPeriodDate,
  postChargeFromPreview,
  setupLedger,
} from "./ledger-helpers.js";

test("AC-15 post charge from preview, cancel posts nothing, payment credit, expenses and bill pay", async ({ page }) => {
  await setupLedger(page);
  const before = await journalEntryCount(page);
  const date = await openPeriodDate(page);

  await openLedger(page);
  await page.getByRole("button", { name: "Post Charge" }).click();
  await fillChargeDetails(page, { chargeType: "rent" });
  const chargeDrawer = page.locator(".drawer");
  await chargeDrawer.getByRole("button", { name: "Review" }).click();
  await expect(chargeDrawer.getByText(/1100/)).toBeVisible();
  await expect(chargeDrawer.getByText(/4000/)).toBeVisible();
  await expect(chargeDrawer.getByText(/debit/i).first()).toBeVisible();
  await expect(chargeDrawer.getByText(/credit/i).first()).toBeVisible();
  await chargeDrawer.getByRole("button", { name: "Cancel" }).click();
  await expect(chargeDrawer).toBeHidden();
  expect(await journalEntryCount(page)).toBe(before);

  await postChargeFromPreview(page, { chargeType: "rent" });
  await postChargeFromPreview(page, {
    chargeType: "parking",
    overrideCents: "500.00",
    overrideReason: "Synthetic parking charge for QA",
  });
  expect(await journalEntryCount(page)).toBe(before + 2);

  await openLedgerTab(page, "Receivables");
  await expect(page.getByRole("link", { name: "rent" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "parking" }).first()).toBeVisible();

  const parkingId = await firstChargeId(page, "parking");
  const cheque = chequeReference();

  await openLedger(page);
  await page.getByRole("button", { name: "Log Payment" }).click();
  const paymentDrawer = page.locator(".drawer");
  await paymentDrawer.getByLabel("Amount (CAD)").fill("3200.00");
  await paymentDrawer.getByLabel("Date").fill(date);
  await paymentDrawer.getByLabel("Method").selectOption("cheque");
  await paymentDrawer.getByLabel("Reference / cheque number").fill(cheque);

  await paymentDrawer.getByLabel(/Allocate to Rent/i).last().fill("2000.00");
  await paymentDrawer.getByLabel(/Allocate to Parking/i).last().fill("250.00");

  await paymentDrawer.getByRole("button", { name: "Review" }).click();
  await expect(paymentDrawer.getByText(/1000/)).toBeVisible();
  await expect(paymentDrawer.getByText(/1100/)).toBeVisible();
  await expect(paymentDrawer.getByText(/2200/)).toBeVisible();
  await paymentDrawer.getByRole("button", { name: "Cancel" }).click();
  await expect(paymentDrawer).toBeHidden();
  expect(await journalEntryCount(page)).toBe(before + 2);

  await page.getByRole("button", { name: "Log Payment" }).click();
  await paymentDrawer.getByLabel("Amount (CAD)").fill("3200.00");
  await paymentDrawer.getByLabel("Date").fill(date);
  await paymentDrawer.getByLabel("Method").selectOption("cheque");
  await paymentDrawer.getByLabel("Reference / cheque number").fill(cheque);
  await paymentDrawer.getByLabel(/Allocate to Rent/i).last().fill("2000.00");
  await paymentDrawer.getByLabel(/Allocate to Parking/i).last().fill("250.00");
  await paymentDrawer.getByRole("button", { name: "Review" }).click();
  await paymentDrawer.getByRole("button", { name: "Post" }).click();
  await expect(paymentDrawer).toBeHidden();

  await openLedgerTab(page, "Receivables");
  await expect(page.getByText(cheque)).toBeVisible();
  await expect(page.getByText(/unapplied|credit/i).first()).toBeVisible();

  await page.getByRole("button", { name: "Allocate credit" }).click();
  const creditDrawer = page.locator(".drawer");
  await expect(creditDrawer).toBeVisible();
  await creditDrawer.getByLabel("Amount (CAD)").fill("100.00");
  await creditDrawer.getByLabel("Charge").selectOption(parkingId);
  await creditDrawer.getByRole("button", { name: "Review" }).click();
  await expect(creditDrawer.getByText(/2200/)).toBeVisible();
  await expect(creditDrawer.getByText(/1100/)).toBeVisible();
  await creditDrawer.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Refund credit" }).click();
  await expect(creditDrawer).toBeVisible();
  await creditDrawer.getByLabel("Amount (CAD)").fill("100.00");
  await creditDrawer.getByRole("button", { name: "Review" }).click();
  await expect(creditDrawer.getByText(/2200/)).toBeVisible();
  await creditDrawer.getByRole("button", { name: "Post" }).click();
  await expect(creditDrawer).toBeHidden();

  await openLedger(page);
  await page.getByRole("button", { name: "Record Expense" }).click();
  const expenseDrawer = page.locator(".drawer");
  await expenseDrawer.getByLabel("Expense account").selectOption({ index: 0 });
  await expenseDrawer.getByLabel("Amount (CAD)").fill("125.00");
  await expenseDrawer.getByLabel("Date").fill(date);
  await expenseDrawer.getByLabel("Paid now").selectOption("yes");
  await expenseDrawer.getByRole("button", { name: "Review" }).click();
  await expect(expenseDrawer.getByText(/debit/i).first()).toBeVisible();
  await expenseDrawer.getByRole("button", { name: "Cancel" }).click();
  const afterCancelExpense = await journalEntryCount(page);

  await page.getByRole("button", { name: "Record Expense" }).click();
  await expenseDrawer.getByLabel("Expense account").selectOption({ index: 0 });
  await expenseDrawer.getByLabel("Amount (CAD)").fill("125.00");
  await expenseDrawer.getByLabel("Date").fill(date);
  await expenseDrawer.getByLabel("Paid now").selectOption("yes");
  await expenseDrawer.getByRole("button", { name: "Review" }).click();
  await expenseDrawer.getByRole("button", { name: "Post" }).click();
  await expect(expenseDrawer).toBeHidden();

  await openLedger(page);
  await page.getByRole("button", { name: "Record Expense" }).click();
  await expenseDrawer.getByLabel("Expense account").selectOption({ index: 0 });
  await expenseDrawer.getByLabel("Amount (CAD)").fill("80.00");
  await expenseDrawer.getByLabel("Date").fill(date);
  await expenseDrawer.getByLabel("Paid now").selectOption("no");
  await expenseDrawer.getByLabel("Due date").fill(date);
  await expenseDrawer.getByRole("button", { name: "Review" }).click();
  await expect(expenseDrawer.getByText(/2000/)).toBeVisible();
  await expenseDrawer.getByRole("button", { name: "Post" }).click();
  await expect(expenseDrawer).toBeHidden();

  await openLedgerTab(page, "Expenses & Payables");
  await expect(page.getByRole("cell", { name: "Paid", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Unpaid", exact: true })).toBeVisible();
  await page.getByRole("row").filter({ hasText: "Unpaid" }).getByRole("link").click();
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Pay bill" }).click();
  const billDrawer = page.locator(".drawer");
  await expect(billDrawer).toBeVisible();
  await billDrawer.getByRole("button", { name: "Review" }).click();
  await expect(billDrawer.getByText(/2000/)).toBeVisible();
  await expect(billDrawer.getByText(/1000/)).toBeVisible();
  await billDrawer.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Unpaid")).toBeVisible();

  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Pay bill" }).click();
  await billDrawer.getByRole("button", { name: "Review" }).click();
  await billDrawer.getByRole("button", { name: "Post" }).click();
  await expect(billDrawer).toBeHidden();
  await expect(page.getByText("Paid")).toBeVisible();
  expect(await journalEntryCount(page)).toBeGreaterThan(afterCancelExpense);
});
