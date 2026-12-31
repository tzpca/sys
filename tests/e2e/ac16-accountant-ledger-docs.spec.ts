import { expect, test } from "@playwright/test";
import { ACCOUNTANT, ensureOwnerAdmin, ensureRoleUsers, signIn, uniqueLabel, waitForWorkspace } from "./helpers";
import { openPeriodDate, setupLedger } from "./ledger-helpers";
import {
  approveCurrentReview,
  continueReview,
  fillExtractedDetails,
  journalCount,
  openTriageReview,
  pdfFile,
  selectSuggestedRecord,
  uploadFromDrawer,
  uploadViaApi,
  vaultDocumentByTitle,
  waitForTriageFile,
} from "./vault-helpers";
import { seededEntity } from "./vault-helpers";

test.describe("AC-16 Accountant receipt, cheque, ledger attach, and duplicate warning", () => {
  test("posts expense and payment from review, links an existing entry, and blocks a duplicate post", async ({
    page,
  }) => {
    test.setTimeout(90000);
    await setupLedger(page);
    await ensureRoleUsers(page);
    const entity = await seededEntity(page);
    const date = await openPeriodDate(page);

    const receiptName = uniqueLabel("qa-ac16-receipt").replace(/\s+/g, "-") + ".pdf";
    const chequeName = uniqueLabel("qa-ac16-cheque").replace(/\s+/g, "-") + ".pdf";
    const attachName = uniqueLabel("qa-ac16-attach").replace(/\s+/g, "-") + ".pdf";
    const receiptTitle = uniqueLabel("QA Receipt Expense");
    const chequeTitle = uniqueLabel("QA Cheque Payment");
    const attachTitle = uniqueLabel("QA Linked Ledger File");
    const chequeRef = uniqueLabel("CHQAC16").replace(/\s+/g, "-");

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    await page.goto("/vault");
    await waitForWorkspace(page);
    await expect(page.getByText("Your Triage Inbox shows financial documents only.")).toBeVisible();

    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(receiptName, `${receiptName} receipt`));
    await page.locator(".drawer").getByRole("link", { name: "Go to Triage Inbox" }).click();
    await waitForTriageFile(page.request, receiptName);

    const beforeExpense = await journalCount(page.request);
    await openTriageReview(page, receiptName);
    await fillExtractedDetails(page, {
      title: receiptTitle,
      documentDate: date,
      reference: uniqueLabel("RCPT").replace(/\s+/g, "-"),
      amountCents: "18750",
    });
    await continueReview(page);
    await page.getByLabel("Category").selectOption("receipt");
    await continueReview(page);
    await page.getByText("Record a new expense", { exact: true }).click();
    await expect(page.getByLabel("Expense account"), "receipt approval reuses Phase 2 expense fields").toBeVisible();
    await page.getByLabel("Expense account").selectOption({ index: 1 });
    await page.getByLabel("Expense date").fill(date);
    await page.getByLabel("Paid now").check();
    await continueReview(page);
    await expect(page.getByText(/record an (unpaid )?expense/i)).toBeVisible();
    await approveCurrentReview(page, /Approve and record expense/);
    expect(await journalCount(page.request)).toBe(beforeExpense + 1);

    const expenseDoc = await vaultDocumentByTitle(page.request, receiptTitle);
    await page.goto(`/vault/documents/${expenseDoc.id}`);
    await waitForWorkspace(page);
    const expenseLink = page.getByRole("link", { name: /Expense/i }).first();
    await expect(expenseLink).toBeVisible();
    await expenseLink.click();
    await waitForWorkspace(page);
    await expect(page.getByRole("link", { name: receiptTitle })).toBeVisible();

    await page.goto("/ledger");
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Post Charge" }).click();
    const chargeDrawer = page.locator(".drawer");
    await chargeDrawer.getByLabel("Service start").fill(date);
    await chargeDrawer.getByLabel("Service end").fill(date);
    await chargeDrawer.getByLabel("Due date").fill(date);
    await chargeDrawer.getByRole("button", { name: "Review" }).click();
    await chargeDrawer.getByRole("button", { name: "Post" }).click();
    await expect(chargeDrawer).toBeHidden();

    await page.goto("/vault");
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(chequeName, `${chequeName} cheque`));
    await waitForTriageFile(page.request, chequeName);
    const beforePayment = await journalCount(page.request);
    await openTriageReview(page, chequeName);
    await fillExtractedDetails(page, {
      title: chequeTitle,
      documentDate: date,
      reference: chequeRef,
      amountCents: "10000",
    });
    await continueReview(page);
    await page.getByLabel("Category").selectOption("cheque");
    await continueReview(page);
    await page.getByText("Log a payment", { exact: true }).click();
    await expect(page.getByLabel("Agreement"), "cheque approval reuses Phase 2 payment fields").toBeVisible();
    await page.getByLabel("Agreement").selectOption({ label: "AGR-0001" });
    await page.getByLabel("Payment date").fill(date);
    await page.getByLabel("Method").selectOption({ label: "Cheque" });
    const allocation = page.getByLabel(/Allocate to /).first();
    await expect(allocation, "cheque approval shows allocation preview").toBeVisible();
    await allocation.fill("100.00");
    await expect(page.getByText(/Allocated CAD 100.00/)).toBeVisible();
    await continueReview(page);
    await approveCurrentReview(page, /Approve and log payment/);
    expect(await journalCount(page.request)).toBe(beforePayment + 1);

    const paymentDoc = await vaultDocumentByTitle(page.request, chequeTitle);
    await page.goto(`/vault/documents/${paymentDoc.id}`);
    await waitForWorkspace(page);
    await page.getByRole("link", { name: /Payment/i }).first().click();
    await waitForWorkspace(page);
    await expect(page.getByRole("link", { name: chequeTitle })).toBeVisible();

    const expenses = await page.request.get("/api/v1/ledger/expenses?limit=50");
    expect(expenses.ok()).toBeTruthy();
    const expenseItems = ((await expenses.json()) as { items: Array<{ id: string }> }).items;
    expect(expenseItems.length).toBeGreaterThan(0);

    await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName: attachName,
      marker: attachName,
      category: "receipt",
    });
    await openTriageReview(page, attachName);
    await fillExtractedDetails(page, { title: attachTitle, documentDate: date, amountCents: "18750" });
    await continueReview(page);
    await continueReview(page);
    await page.getByText("Attach to an existing expense or payment", { exact: true }).click();
    await expect(page.getByLabel("Ledger type")).toBeVisible();
    await page.getByLabel("Ledger type").selectOption({ label: "Expense" });
    await page.getByRole("combobox", { name: "Record" }).selectOption({ index: 1 });
    await continueReview(page);
    const beforeAttach = await journalCount(page.request);
    await approveCurrentReview(page, /Approve and file document|Approve/);
    expect(await journalCount(page.request)).toBe(beforeAttach);
    const attached = await vaultDocumentByTitle(page.request, attachTitle);
    await page.goto(`/vault/documents/${attached.id}`);
    await waitForWorkspace(page);
    await expect(page.getByRole("link", { name: /Expense/i }).first()).toBeVisible();

    await page.goto("/vault");
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Upload document" }).click();
    await uploadFromDrawer(page, pdfFile(receiptName, `${receiptName} receipt`));
    await expect(page.locator(".drawer").getByText(/Duplicate warning/i)).toBeVisible();
    await expect(page.locator(".drawer").getByText(receiptTitle)).toBeVisible();
    await expect(page.locator(".drawer").getByRole("link", { name: "Open existing file" })).toBeVisible();
    const afterDup = await journalCount(page.request);
    await page.locator(".drawer").getByRole("button", { name: "Reject as duplicate" }).click();
    expect(await journalCount(page.request)).toBe(afterDup);
  });
});
