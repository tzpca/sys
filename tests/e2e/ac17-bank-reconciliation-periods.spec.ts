import { expect, test, type Page } from "@playwright/test";
import { waitForWorkspace } from "./helpers.js";
import { ensureBankAccount, openLedger, openLedgerTab, openPeriodDate, setupLedger } from "./ledger-helpers.js";

async function submitCompleteReconciliation(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: /Complete/i }).click();
  const completeDrawer = page.locator(".drawer");
  await expect(completeDrawer.getByRole("heading", { name: "Complete reconciliation" })).toBeVisible();
  await completeDrawer.getByRole("button", { name: "Review" }).click();
  await completeDrawer.getByRole("button", { name: "Complete" }).click();
}

test("AC-17 CSV import, matching, reconciliation balance gate, period close and owner reopen", async ({ page }) => {
  await setupLedger(page);
  const date = await openPeriodDate(page);
  await page.goto("/ledger");
  await page.getByRole("button", { name: "Log Payment" }).click();
  const paymentDrawer = page.locator(".drawer");
  await paymentDrawer.getByLabel("Amount (CAD)").fill("100.00");
  await paymentDrawer.getByLabel("Date").fill(date);
  await paymentDrawer.getByLabel("Reference / cheque number").fill("CHQ-BANK-1");
  await paymentDrawer.getByRole("button", { name: "Review" }).click();
  await paymentDrawer.getByRole("button", { name: "Post" }).click();
  await expect(paymentDrawer).toBeHidden();

  await openLedger(page);
  await page.getByRole("button", { name: "Record Expense" }).click();
  const expenseDrawer = page.locator(".drawer");
  await expenseDrawer.getByLabel("Expense account").selectOption({ index: 0 });
  await expenseDrawer.getByLabel("Amount (CAD)").fill("25.00");
  await expenseDrawer.getByLabel("Date").fill(date);
  await expenseDrawer.getByRole("button", { name: "Review" }).click();
  await expenseDrawer.getByRole("button", { name: "Post" }).click();
  await expect(expenseDrawer).toBeHidden();

  const bankId = await ensureBankAccount(page, "4242");
  const csv = [
    "date,description,amount,reference",
    `${date},Synthetic tenant receipt,100.00,CHQ-BANK-1`,
    `${date},Synthetic vendor payment,-25.00,EXP-1`,
    `${date},Synthetic unmatched fee,-15.00,FEE-1`,
  ].join("\n");

  await openLedgerTab(page, "Bank Reconciliation");
  await page.getByRole("button", { name: "Import CSV" }).click();
  const csvDrawer = page.locator(".drawer");
  await expect(csvDrawer).toBeVisible();
  await csvDrawer.getByLabel("CSV content").fill(csv);
  await csvDrawer.getByRole("button", { name: "Review" }).click();
  await expect(csvDrawer.getByText(/previewed|rows/i).first()).toBeVisible();
  await csvDrawer.getByRole("button", { name: "Cancel" }).click();
  const beforeCommit = (await (await page.request.get(`/api/v1/ledger/bank-accounts/${bankId}/statement-lines?limit=50`)).json()) as {
    total: number;
  };
  expect(beforeCommit.total).toBe(0);

  await page.getByRole("button", { name: "Import CSV" }).click();
  await csvDrawer.getByLabel("CSV content").fill(csv);
  await csvDrawer.getByRole("button", { name: "Review" }).click();
  await csvDrawer.getByRole("button", { name: "Post" }).click();
  await expect(csvDrawer).toBeHidden();

  await page.goto(`/ledger/bank-accounts/${bankId}`);
  await waitForWorkspace(page);
  await expect(page.getByText(/Synthetic tenant receipt|unmatched/i).first()).toBeVisible();

  await page.getByRole("listitem").filter({ hasText: "Synthetic tenant receipt" }).getByRole("button", { name: "Suggestions" }).click();
  const matchDrawer = page.locator(".drawer");
  await expect(matchDrawer.getByRole("heading", { name: /Confirm suggested match/i })).toBeVisible();
  const suggestedLine = matchDrawer.getByLabel("Suggested journal line");
  await expect(suggestedLine).toBeVisible();
  await expect(suggestedLine.locator("option")).not.toHaveCount(0);
  await expect(suggestedLine).not.toHaveValue("");
  await matchDrawer.getByRole("button", { name: "Review" }).click();
  await expect(matchDrawer.getByRole("button", { name: "Post" })).toBeVisible();
  await matchDrawer.getByRole("button", { name: "Post" }).click();
  await expect(matchDrawer).toBeHidden();

  await page.getByRole("listitem").filter({ hasText: "Synthetic vendor payment" }).getByRole("button", { name: "Manual match" }).click();
  await expect(matchDrawer.getByRole("heading", { name: /Manual match/i })).toBeVisible();
  const statementSelect = matchDrawer.getByLabel("Statement line");
  await expect(statementSelect).toBeVisible();
  await expect(statementSelect.locator("option", { hasText: "Synthetic vendor payment" })).toHaveCount(1);
  const statementOptions = await statementSelect.locator("option").allTextContents();
  const vendorLine = statementOptions.find((label) => label.includes("Synthetic vendor payment"));
  expect(vendorLine, "vendor statement line").toBeTruthy();
  await statementSelect.selectOption({ label: vendorLine! });
  const journalSelect = matchDrawer.getByLabel("Journal line");
  await expect(journalSelect).toBeVisible();
  await expect(journalSelect.locator("option").filter({ hasText: /CAD 25\.00/ })).not.toHaveCount(0);
  const journalOptions = await journalSelect.locator("option").allTextContents();
  const expenseLine = journalOptions.find((label) => label.includes("-CAD 25.00") || label.includes("CAD 25.00"));
  expect(expenseLine, "manual match journal line").toBeTruthy();
  await journalSelect.selectOption({ label: expenseLine! });
  await matchDrawer.getByRole("button", { name: "Review" }).click();
  await matchDrawer.getByRole("button", { name: /Post|Confirm|Save/ }).click();
  await expect(matchDrawer).toBeHidden();

  await page.getByRole("listitem").filter({ hasText: "Synthetic unmatched fee" }).getByRole("button", { name: "Create entry" }).click();
  const createDrawer = page.locator(".drawer");
  await expect(createDrawer).toBeVisible();
  await createDrawer.getByLabel("Counter account").selectOption({ label: "5900 Other Operating Expenses" });
  await createDrawer.getByRole("button", { name: "Review" }).click();
  await expect(createDrawer.getByRole("button", { name: "Post" })).toBeVisible();
  await expect(createDrawer.getByText(/debit/i).first()).toBeVisible();
  await expect(createDrawer.getByText(/credit/i).first()).toBeVisible();
  await createDrawer.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("listitem").filter({ hasText: "Synthetic unmatched fee" }).getByRole("button", { name: "Create entry" }).click();
  await createDrawer.getByLabel("Counter account").selectOption({ label: "5900 Other Operating Expenses" });
  await createDrawer.getByRole("button", { name: "Review" }).click();
  await createDrawer.getByRole("button", { name: "Post" }).click();
  await expect(createDrawer).toBeHidden();

  const recsBefore = (await (await page.request.get("/api/v1/ledger/reconciliations?limit=50")).json()) as {
    items: Array<{ id: string; status: string; closingBalanceCents: number }>;
  };
  const knownIds = new Set(recsBefore.items.map((item) => item.id));

  await openLedgerTab(page, "Bank Reconciliation");
  await page.getByRole("button", { name: "Start reconciliation" }).click();
  const reconDrawer = page.locator(".drawer");
  await expect(reconDrawer).toBeVisible();
  await reconDrawer.getByLabel("Statement start").fill(date);
  await reconDrawer.getByLabel("Statement end").fill(date);
  await reconDrawer.getByLabel("Opening balance (CAD)").fill("0.00");
  await reconDrawer.getByLabel("Closing balance (CAD)").fill("0.00");
  await reconDrawer.getByRole("button", { name: "Review" }).click();
  await reconDrawer.getByRole("button", { name: "Post" }).click();
  await expect(reconDrawer).toBeHidden();

  const recs = (await (await page.request.get("/api/v1/ledger/reconciliations?limit=50")).json()) as {
    items: Array<{ id: string; status: string; closingBalanceCents: number }>;
  };
  const unbalanced = recs.items.find((item) => !knownIds.has(item.id) && item.closingBalanceCents === 0);
  expect(unbalanced, "unbalanced reconciliation created by this test").toBeTruthy();
  knownIds.add(unbalanced!.id);
  await page.goto(`/ledger/reconciliations/${unbalanced!.id}`);
  await waitForWorkspace(page);
  await expect(page.getByRole("button", { name: "Actions" })).toBeVisible();
  await expect(page.getByText("The difference must be zero before this reconciliation can be completed.")).toBeVisible();

  await submitCompleteReconciliation(page);
  await expect(page.getByText("The difference must be zero before this reconciliation can be completed.")).toBeVisible();
  const stillOpen = (await (await page.request.get(`/api/v1/ledger/reconciliations/${unbalanced!.id}`)).json()) as {
    status: string;
  };
  expect(stillOpen.status).toBe("open");
  await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".drawer")).toBeHidden();

  await openLedgerTab(page, "Bank Reconciliation");
  await page.getByRole("button", { name: "Start reconciliation" }).click();
  await expect(reconDrawer).toBeVisible();
  await reconDrawer.getByLabel("Statement start").fill(date);
  await reconDrawer.getByLabel("Statement end").fill(date);
  await reconDrawer.getByLabel("Opening balance (CAD)").fill("0.00");
  await reconDrawer.getByLabel("Closing balance (CAD)").fill("60.00");
  await reconDrawer.getByRole("button", { name: "Review" }).click();
  await reconDrawer.getByRole("button", { name: "Post" }).click();
  await expect(reconDrawer).toBeHidden();

  const recsAfter = (await (await page.request.get("/api/v1/ledger/reconciliations?limit=50")).json()) as {
    items: Array<{ id: string; status: string; closingBalanceCents: number }>;
  };
  const balanced = recsAfter.items.find((item) => !knownIds.has(item.id) && item.closingBalanceCents === 6000);
  expect(balanced, "balanced open reconciliation").toBeTruthy();
  await page.goto(`/ledger/reconciliations/${balanced!.id}`);
  await waitForWorkspace(page);
  await expect(page.getByText("Difference")).toBeVisible();
  await submitCompleteReconciliation(page);
  await expect(page.locator(".drawer")).toBeHidden();
  await expect(page.getByText("Completed")).toBeVisible();
  const completed = (await (await page.request.get(`/api/v1/ledger/reconciliations/${balanced!.id}`)).json()) as {
    status: string;
  };
  expect(completed.status).toBe("completed");

  await openLedgerTab(page, "Periods");
  await page.getByRole("button", { name: "Close" }).click();
  const closeDrawer = page.locator(".drawer");
  await expect(closeDrawer).toBeVisible();
  await closeDrawer.getByRole("button", { name: "Review" }).click();
  await closeDrawer.getByRole("button", { name: /Close|Post|Confirm/ }).click();
  await expect(closeDrawer).toBeHidden();
  await expect(page.getByRole("cell", { name: "Closed", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Reopen" }).click();
  const reopenDrawer = page.locator(".drawer");
  await expect(reopenDrawer).toBeVisible();
  await reopenDrawer.getByLabel(/reason/i).fill("Synthetic owner reopen for QA");
  await reopenDrawer.getByRole("button", { name: "Review" }).click();
  await reopenDrawer.getByRole("button", { name: "Reopen" }).click();
  await expect(reopenDrawer).toBeHidden();
  await expect(page.getByRole("cell", { name: "Open", exact: true })).toBeVisible();
});
