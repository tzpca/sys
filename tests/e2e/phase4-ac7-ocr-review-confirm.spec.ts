import { expect, test } from "@playwright/test";
import {
  assertDataRequestsAreApiV1,
  assertNoClientErrors,
  gotoHash,
  monitorPage,
} from "./helpers.ts";
import {
  apiJson,
  dashboardSnapshot,
  documentRow,
  filterReviewStatus,
  openDocuments,
  openReviewItem,
  textFile,
  uploadDocument,
} from "./document-helpers.ts";

const CHEQUE_TITLE = "QA AC7 Cheque";
const RECEIPT_TITLE = "QA AC7 Receipt";
const REJECT_TITLE = "QA AC7 Reject Receipt";
const CHEQUE_REF = "CHQ-AC7-77";
const RECEIPT_VENDOR = "QA AC7 Vendor Ltd";

type Payment = { id: string; reference: string | null; receivedAmountCents: number; method: string | null };
type Expense = { id: string; vendorName: string | null; amountCents: number };
type ReviewItem = {
  id: string;
  status: string;
  document: { title: string | null };
  appliedRecordType: string | null;
  appliedRecordId: string | null;
};
type DocumentRecord = {
  id: string;
  title: string | null;
  attachments: Array<{ targetType: string; targetId: string }>;
};

test.describe("AC-7 cheque and receipt OCR review confirm flow", () => {
  test("scans stay pending with zero auto-post, then confirm, reject, and 409 guard", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const monitor = monitorPage(page);

    const dashboardBefore = await dashboardSnapshot(page);
    const paymentsBefore = await apiJson<Payment[]>(page, "/api/v1/payments");
    const expensesBefore = await apiJson<Expense[]>(page, "/api/v1/expenses");

    await openDocuments(page);
    await uploadDocument(page, {
      file: textFile(
        "qa-ac7-cheque.txt",
        "Payer: Casey Grower\nDate: 2026-04-10\nAmount: 80.00\nCheque No: CHQ-AC7-77\nMemo: April rent\n",
      ),
      category: "cheque",
      title: CHEQUE_TITLE,
      scan: true,
    });
    await uploadDocument(page, {
      file: textFile(
        "qa-ac7-receipt.txt",
        "Vendor: QA AC7 Vendor Ltd\nDate: 2026-04-11\nTotal: 33.00\nTax: 1.50\nCategory: maintenance\n",
      ),
      category: "receipt",
      title: RECEIPT_TITLE,
      scan: true,
    });
    await uploadDocument(page, {
      file: textFile(
        "qa-ac7-reject.txt",
        "Vendor: QA AC7 Reject Vendor\nDate: 2026-04-12\nTotal: 9.00\nTax: 0.00\nCategory: other\n",
      ),
      category: "receipt",
      title: REJECT_TITLE,
      scan: true,
    });

    await filterReviewStatus(page, "pending");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_TITLE) })).toContainText("PENDING");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_TITLE) })).toContainText("Post Received Payment");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_TITLE) })).toContainText("PENDING");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_TITLE) })).toContainText("Create Expense");
    await expect(page.getByRole("row", { name: new RegExp(REJECT_TITLE) })).toContainText("PENDING");

    const dashboardPending = await dashboardSnapshot(page);
    expect(dashboardPending).toEqual(dashboardBefore);
    const paymentsPending = await apiJson<Payment[]>(page, "/api/v1/payments");
    const expensesPending = await apiJson<Expense[]>(page, "/api/v1/expenses");
    expect(paymentsPending).toEqual(paymentsBefore);
    expect(expensesPending).toEqual(expensesBefore);

    await gotoHash(page, "#/payments");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_REF) })).toHaveCount(0);
    await gotoHash(page, "#/expenses");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_VENDOR) })).toHaveCount(0);

    await openDocuments(page);
    await openReviewItem(page, CHEQUE_TITLE);
    await expect(page.locator(".review-detail")).toContainText("PENDING");
    await expect(page.locator(".review-detail pre.document-preview-text")).toContainText("Payer: Casey Grower");
    await expect(page.locator("#review-action")).toHaveValue("post_payment");
    await expect(page.getByLabel("Amount (cents)")).toHaveValue("8000");
    await expect(page.getByLabel("Received date")).toHaveValue("2026-04-10");
    await expect(page.getByLabel("Reference / cheque number")).toHaveValue(CHEQUE_REF);
    await expect(page.getByLabel("Payer")).toHaveValue("Casey Grower");
    await page.locator("#review-lease").selectOption({ label: "Casey Grower · 2025-03-01" });
    await page.getByLabel("Payer").fill("Casey Grower");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/confirm") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Confirm & Apply" }).click(),
    ]);
    await expect(page.getByRole("button", { name: "Confirm & Apply" })).toHaveCount(0);

    await filterReviewStatus(page, "confirmed");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_TITLE) })).toContainText("CONFIRMED");
    await openReviewItem(page, CHEQUE_TITLE);
    await expect(page.locator(".review-detail")).toContainText("CONFIRMED");
    await expect(page.getByRole("button", { name: "Confirm & Apply" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Reject" })).toBeDisabled();

    await gotoHash(page, "#/payments");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_REF) })).toContainText("CAD 80.00");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_REF) })).toContainText("Paid");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_REF) })).toContainText("Cheque");

    const paymentsAfterCheque = await apiJson<Payment[]>(page, "/api/v1/payments");
    expect(paymentsAfterCheque.length).toBe(paymentsBefore.length + 1);
    const posted = paymentsAfterCheque.find((payment) => payment.reference === CHEQUE_REF);
    expect(posted).toBeTruthy();
    expect(posted?.receivedAmountCents).toBe(8000);
    expect(posted?.method).toBe("cheque");

    const documentsAfterCheque = await apiJson<DocumentRecord[]>(page, "/api/v1/documents");
    const chequeDoc = documentsAfterCheque.find((document) => document.title === CHEQUE_TITLE);
    expect(chequeDoc?.attachments.some((link) => link.targetType === "payment" && link.targetId === posted?.id)).toBeTruthy();

    await openDocuments(page);
    await expect(documentRow(page, CHEQUE_TITLE)).toContainText("Payment ·");

    const dashboardAfterCheque = await dashboardSnapshot(page);
    expect(dashboardAfterCheque.received).not.toEqual(dashboardBefore.received);

    await openDocuments(page);
    await openReviewItem(page, RECEIPT_TITLE);
    await expect(page.locator(".review-detail pre.document-preview-text")).toContainText("Vendor: QA AC7 Vendor Ltd");
    await expect(page.locator("#review-action")).toHaveValue("create_expense");
    await expect(page.getByLabel("Vendor")).toHaveValue(RECEIPT_VENDOR);
    await expect(page.getByLabel("Amount (cents)")).toHaveValue("3300");
    await expect(page.getByLabel("Incurred date")).toHaveValue("2026-04-11");
    await page.locator("#review-scope-type").selectOption("property");
    await expect(page.locator("#review-scope-id")).toContainText("Harbor Warehouse");
    await page.locator("#review-scope-id").selectOption({ label: "Harbor Warehouse" });
    await page.getByLabel("Vendor").fill(RECEIPT_VENDOR);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/confirm") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Confirm & Apply" }).click(),
    ]);
    await expect(page.getByRole("button", { name: "Confirm & Apply" })).toHaveCount(0);

    await gotoHash(page, "#/expenses");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_VENDOR) })).toContainText("CAD 33.00");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_VENDOR) })).toContainText("Maintenance");

    const expensesAfterReceipt = await apiJson<Expense[]>(page, "/api/v1/expenses");
    expect(expensesAfterReceipt.length).toBe(expensesBefore.length + 1);
    const createdExpense = expensesAfterReceipt.find((expense) => expense.vendorName === RECEIPT_VENDOR);
    expect(createdExpense?.amountCents).toBe(3300);

    const documentsAfterReceipt = await apiJson<DocumentRecord[]>(page, "/api/v1/documents");
    const receiptDoc = documentsAfterReceipt.find((document) => document.title === RECEIPT_TITLE);
    expect(
      receiptDoc?.attachments.some(
        (link) => link.targetType === "expense" && link.targetId === createdExpense?.id,
      ),
    ).toBeTruthy();

    const dashboardAfterReceipt = await dashboardSnapshot(page);
    expect(dashboardAfterReceipt.expenses).not.toEqual(dashboardBefore.expenses);
    await expect(
      page.locator("#dashboard-results").getByRole("heading", { name: "Total Expenses" }).locator("xpath=.."),
    ).not.toHaveText(dashboardBefore.expenses);

    await openDocuments(page);
    await expect(documentRow(page, RECEIPT_TITLE)).toContainText("Expense ·");

    const dashboardBeforeReject = await dashboardSnapshot(page);
    const paymentsBeforeReject = await apiJson<Payment[]>(page, "/api/v1/payments");
    const expensesBeforeReject = await apiJson<Expense[]>(page, "/api/v1/expenses");

    await openDocuments(page);
    await openReviewItem(page, REJECT_TITLE);
    await expect(page.locator(".review-detail")).toContainText("PENDING");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/reject") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Reject" }).click(),
    ]);
    await filterReviewStatus(page, "rejected");
    await expect(page.getByRole("row", { name: new RegExp(REJECT_TITLE) })).toContainText("REJECTED");

    const dashboardAfterReject = await dashboardSnapshot(page);
    expect(dashboardAfterReject).toEqual(dashboardBeforeReject);
    expect(await apiJson<Payment[]>(page, "/api/v1/payments")).toEqual(paymentsBeforeReject);
    expect(await apiJson<Expense[]>(page, "/api/v1/expenses")).toEqual(expensesBeforeReject);

    const confirmedItems = await apiJson<ReviewItem[]>(page, "/api/v1/review-queue?status=confirmed");
    const chequeItem = confirmedItems.find((item) => item.document.title === CHEQUE_TITLE);
    const receiptItem = confirmedItems.find((item) => item.document.title === RECEIPT_TITLE);
    expect(chequeItem).toBeTruthy();
    expect(receiptItem).toBeTruthy();

    const duplicateCheque = await page.request.post(`/api/v1/review-queue/${chequeItem?.id}/confirm`, {
      data: {
        action: "post_payment",
        fields: {
          leaseId: posted?.id,
          amountCents: 8000,
          receivedDate: "2026-04-10",
          method: "cheque",
          reference: CHEQUE_REF,
        },
      },
    });
    expect(duplicateCheque.status()).toBe(409);

    const duplicateReceipt = await page.request.post(`/api/v1/review-queue/${receiptItem?.id}/confirm`, {
      data: {
        action: "create_expense",
        fields: {
          scopeType: "property",
          scopeId: createdExpense?.id,
          category: "maintenance",
          classification: "operating",
          frequency: "one_off",
          amountCents: 3300,
          incurredDate: "2026-04-11",
        },
      },
    });
    expect(duplicateReceipt.status()).toBe(409);

    const rejectedItems = await apiJson<ReviewItem[]>(page, "/api/v1/review-queue?status=rejected");
    const rejectedItem = rejectedItems.find((item) => item.document.title === REJECT_TITLE);
    expect(rejectedItem).toBeTruthy();
    const confirmRejected = await page.request.post(`/api/v1/review-queue/${rejectedItem?.id}/confirm`, {
      data: {
        action: "create_expense",
        fields: {
          scopeType: "property",
          scopeId: createdExpense?.id,
          category: "other",
          classification: "operating",
          frequency: "one_off",
          amountCents: 900,
          incurredDate: "2026-04-12",
        },
      },
    });
    expect(confirmRejected.status()).toBe(409);

    const paymentsAfterDup = await apiJson<Payment[]>(page, "/api/v1/payments");
    const expensesAfterDup = await apiJson<Expense[]>(page, "/api/v1/expenses");
    expect(paymentsAfterDup.filter((payment) => payment.reference === CHEQUE_REF)).toHaveLength(1);
    expect(expensesAfterDup.filter((expense) => expense.vendorName === RECEIPT_VENDOR)).toHaveLength(1);
    expect(paymentsAfterDup.length).toBe(paymentsAfterCheque.length);
    expect(expensesAfterDup.length).toBe(expensesAfterReceipt.length);

    await gotoHash(page, "#/payments");
    await expect(page.getByRole("row", { name: new RegExp(CHEQUE_REF) })).toHaveCount(1);
    await gotoHash(page, "#/expenses");
    await expect(page.getByRole("row", { name: new RegExp(RECEIPT_VENDOR) })).toHaveCount(1);

    assertDataRequestsAreApiV1(monitor);
    assertNoClientErrors(monitor);
  });
});
