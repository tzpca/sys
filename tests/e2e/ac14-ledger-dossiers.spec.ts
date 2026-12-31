import { expect, test } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  ENTITY_A,
  PARTY_A,
  SPACE_A,
  findByName,
  waitForWorkspace,
} from "./helpers.js";
import {
  LEDGER_TABS,
  assertFinancialDossierChrome,
  assertViewingScreenHasNoMutationControls,
  ensureBankAccount,
  firstChargeId,
  journalEntryCount,
  openLedger,
  openLedgerTab,
  openPeriodDate,
  postChargeFromPreview,
  setupLedger,
} from "./ledger-helpers.js";

test("AC-14 ledger navigation shows every read-only tab", async ({ page }) => {
  await setupLedger(page);
  await openLedger(page);
  for (const tab of LEDGER_TABS) {
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }
  await expect(page.getByText("No journal entries yet. Set up the ledger and record opening balances to begin.")).toBeVisible();

  for (const tab of LEDGER_TABS) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Ledger" })).toBeVisible();
    await assertViewingScreenHasNoMutationControls(page);
  }
});

test("AC-14 financial dossiers open by shareable URL with chrome and no inline editors", async ({ page }) => {
  await setupLedger(page);
  await postChargeFromPreview(page, { chargeType: "rent" });
  expect(await journalEntryCount(page)).toBeGreaterThan(0);

  const date = await openPeriodDate(page);
  await openLedger(page);
  await page.getByRole("button", { name: "Log Payment" }).click();
  const paymentDrawer = page.locator(".drawer");
  const chargeId = await firstChargeId(page, "rent");
  await paymentDrawer.getByLabel("Amount (CAD)").fill("1000.00");
  await paymentDrawer.getByLabel("Date").fill(date);
  await paymentDrawer.getByLabel("Reference / cheque number").fill("CHQ-AC14");
  await paymentDrawer.getByLabel(/Allocate to Rent/i).last().fill("1000.00");
  await paymentDrawer.getByRole("button", { name: "Review" }).click();
  await paymentDrawer.getByRole("button", { name: "Post" }).click();
  await expect(paymentDrawer).toBeHidden();

  await openLedger(page);
  await page.getByRole("button", { name: "Record Expense" }).click();
  const expenseDrawer = page.locator(".drawer");
  await expenseDrawer.getByLabel("Expense account").selectOption({ index: 0 });
  await expenseDrawer.getByLabel("Amount (CAD)").fill("45.00");
  await expenseDrawer.getByLabel("Date").fill(date);
  await expenseDrawer.getByRole("button", { name: "Review" }).click();
  await expenseDrawer.getByRole("button", { name: "Post" }).click();
  await expect(expenseDrawer).toBeHidden();

  await ensureBankAccount(page, "4242");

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

  const entries = (await (await page.request.get("/api/v1/ledger/entries?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const payments = (await (await page.request.get("/api/v1/ledger/payments?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const charges = (await (await page.request.get("/api/v1/ledger/charges?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const expenses = (await (await page.request.get("/api/v1/ledger/expenses?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const accounts = (await (await page.request.get("/api/v1/ledger/accounts?limit=200")).json()) as {
    items: Array<{ id: string; code: string }>;
  };
  const banks = (await (await page.request.get("/api/v1/ledger/bank-accounts?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };
  const recs = (await (await page.request.get("/api/v1/ledger/reconciliations?limit=50")).json()) as {
    items: Array<{ id: string }>;
  };

  expect(entries.items[0], "journal entry").toBeTruthy();
  expect(payments.items[0], "payment").toBeTruthy();
  expect(charges.items[0], "charge").toBeTruthy();
  expect(expenses.items[0], "expense").toBeTruthy();
  expect(accounts.items.find((item) => item.code === "1000"), "account 1000").toBeTruthy();
  expect(banks.items[0], "bank account").toBeTruthy();

  const urls = [
    `/ledger/entries/${entries.items[0]!.id}`,
    `/ledger/payments/${payments.items[0]!.id}`,
    `/ledger/charges/${charges.items[0]!.id}`,
    `/ledger/expenses/${expenses.items[0]!.id}`,
    `/ledger/accounts/${accounts.items.find((item) => item.code === "1000")!.id}`,
    `/ledger/bank-accounts/${banks.items[0]!.id}`,
  ];
  if (recs.items[0]) {
    urls.push(`/ledger/reconciliations/${recs.items[0].id}`);
  }

  for (const url of urls) {
    await page.goto(url);
    await waitForWorkspace(page);
    await assertFinancialDossierChrome(page);
  }
  expect(recs.items[0], "reconciliation dossier requires a reconciliation").toBeTruthy();
});

test("AC-14 entity, asset, space, party, and agreement dossiers expose financial tabs and links", async ({ page }) => {
  await setupLedger(page);
  await postChargeFromPreview(page, { chargeType: "rent" });

  const entity = await findByName<{ id: string; legalName: string }>(page, "/api/v1/entities?limit=200", "legalName", ENTITY_A);
  const asset = await findByName<{ id: string; name: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
  const party = await findByName<{ id: string; displayName: string }>(page, "/api/v1/parties?limit=200", "displayName", PARTY_A);
  const agreement = await findByName<{ id: string; code: string; spaces: Array<{ id: string; name: string }> }>(
    page,
    "/api/v1/agreements?limit=200",
    "code",
    AGREEMENT_A,
  );
  const space = agreement.spaces[0];
  expect(space, SPACE_A).toBeTruthy();

  await page.goto(`/entities/${entity.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Ledger", exact: true }).click();
  await expect(page.getByRole("link", { name: /ledger|account|period|journal/i }).first()).toBeVisible();

  await page.goto(`/assets/${asset.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Financials", exact: true }).click();
  const assetCharge = page.getByRole("link", { name: /rent|charge|CAD/i });
  await expect(assetCharge.first()).toBeVisible();
  await assetCharge.first().click();
  await waitForWorkspace(page);
  await expect(page).toHaveURL(/\/ledger\/charges\//);
  await page.goBack();

  await page.goto(`/spaces/${space!.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Financials", exact: true }).click();
  await expect(page.getByRole("link", { name: /rent|charge|CAD|agreement/i }).first()).toBeVisible();

  await page.goto(`/parties/${party.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Financials", exact: true }).click();
  await expect(page.getByText(/statement|payment|bill/i).first()).toBeVisible();
  const paymentLink = page.getByRole("link", { name: /payment|statement|CHQ|CAD|\d{4}-\d{2}-\d{2}/i });
  if (await paymentLink.first().isVisible()) {
    await paymentLink.first().click();
    await waitForWorkspace(page);
  }

  await page.goto(`/agreements/${agreement.id}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Receivables", exact: true }).click();
  const chargeLink = page.getByRole("link", { name: /rent|charge|parking/i });
  await expect(chargeLink.first()).toBeVisible();
  await chargeLink.first().click();
  await waitForWorkspace(page);
  await expect(page).toHaveURL(/\/ledger\/charges\//);
  await page.getByRole("link", { name: "Agreement", exact: true }).click();
  await waitForWorkspace(page);
  await expect(page).toHaveURL(new RegExp(`/agreements/${agreement.id}`));

  await page.getByRole("button", { name: "Deposits", exact: true }).click();
  await expect(page.getByText(/deposit required|held|Required/i).first()).toBeVisible();
});
