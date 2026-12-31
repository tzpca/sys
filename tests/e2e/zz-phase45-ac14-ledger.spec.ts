import { expect, test, type Page } from "@playwright/test";
import { ENTITY_A, ensureOwnerAdmin, uniqueLabel } from "./helpers";
import { ensureBankAccount, openLedger, openLedgerTab, openPeriodDate, setupLedger } from "./ledger-helpers";
import { prepareDesktop } from "./phase45-helpers";

async function waitForLedgerReady(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Ledger", exact: true })).toBeVisible();
  await expect(page.getByText("Loading…")).toHaveCount(0);
}

async function selectLedgerEntity(page: Page, label: string): Promise<void> {
  const entitySelect = page.locator(".content").getByLabel("Holding Entity");
  await expect(entitySelect.getByRole("option", { name: label })).toHaveCount(1);
  const current = await entitySelect.locator("option:checked").innerText();
  if (current.trim() !== label) {
    const reloadDone = page.waitForResponse(
      (response) => response.url().includes("/api/v1/ledger/entries") && response.ok(),
    );
    await entitySelect.selectOption({ label });
    await reloadDone;
  }
  await expect(entitySelect.locator("option:checked")).toHaveText(label);
  await waitForLedgerReady(page);
}

async function openSetupLedgerDrawer(page: Page, entityName?: string) {
  await waitForLedgerReady(page);
  await expect(page.getByRole("button", { name: "Set up ledger" })).toBeVisible();
  await page.getByRole("button", { name: "Set up ledger" }).click();
  const drawer = page.locator(".drawer");
  await expect(drawer.getByRole("heading", { name: "Set up ledger" })).toBeVisible();
  await expect(drawer.getByLabel("Holding Entity")).toBeVisible();
  await expect(drawer.getByLabel("First period start")).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Review" })).toBeVisible();
  if (entityName) {
    await expect(drawer.getByLabel("Holding Entity").locator("option:checked")).toHaveText(entityName);
  }
  await waitForLedgerReady(page);
  await expect(drawer.getByRole("heading", { name: "Set up ledger" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Review" })).toBeVisible();
  return drawer;
}

test.describe("Phase 4.5 AC-14 Set up ledger and Bank Reconciliation actions", () => {
  test("shows Set up ledger only for uninitialized permitted entities and keeps bank actions inline", async ({
    page,
  }) => {
    test.setTimeout(120000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await setupLedger(page);

    const entityName = uniqueLabel("QA Ledger Setup Entity");
    const created = await page.request.post("/api/v1/entities", { data: { legalName: entityName } });
    expect(created.ok(), await created.text()).toBeTruthy();

    await openLedger(page);
    await waitForLedgerReady(page);
    await selectLedgerEntity(page, entityName);
    await expect(page.getByRole("button", { name: "Set up ledger" })).toBeVisible();
    const drawer = await openSetupLedgerDrawer(page, entityName);
    await drawer.getByLabel("First period start").fill(await openPeriodDate(page).catch(() => "2026-12-01"));
    await drawer.getByRole("button", { name: "Review" }).click();
    await expect(drawer.getByRole("button", { name: /Save|Post|Set up/ })).toBeVisible();
    await expect(drawer.getByText(/Create the ledger book/)).toBeVisible();
    await drawer.getByRole("button", { name: /Save|Post|Set up/ }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("button", { name: "Set up ledger" })).toHaveCount(0);
    await page.reload();
    await waitForLedgerReady(page);
    await selectLedgerEntity(page, entityName);
    await expect(page.getByRole("button", { name: "Set up ledger" })).toHaveCount(0);

    const otherName = uniqueLabel("QA Ledger Still Open");
    const other = await page.request.post("/api/v1/entities", { data: { legalName: otherName } });
    expect(other.ok()).toBeTruthy();
    await openLedger(page);
    await waitForLedgerReady(page);
    await selectLedgerEntity(page, "All holding entities");
    await expect(page.getByRole("button", { name: "Set up ledger" })).toBeVisible();
    const setup = await openSetupLedgerDrawer(page);
    const setupEntity = setup.getByLabel("Holding Entity");
    await expect(setupEntity.getByRole("option", { name: otherName }), "setup lists the uninitialized entity").toHaveCount(1);
    await expect(setupEntity.getByRole("option", { name: entityName }), "setup omits entities that already have a ledger").toHaveCount(0);
    await setup.getByRole("button", { name: "Cancel" }).click();

    await openLedger(page);
    await waitForLedgerReady(page);
    await selectLedgerEntity(page, ENTITY_A);
    await setupLedger(page);
    await expect(page.getByRole("link", { name: "1000" })).toBeVisible();
    const date = await openPeriodDate(page);
    const bankId = await ensureBankAccount(page, "4242");
    const csv = [
      "date,description,amount,reference",
      `${date},Synthetic unmatched phase45 fee,-15.00,FEE-P45`,
    ].join("\n");
    await openLedgerTab(page, "Bank Reconciliation");
    await page.getByRole("button", { name: "Import CSV" }).click();
    const csvDrawer = page.locator(".drawer");
    await csvDrawer.getByLabel("CSV content").fill(csv);
    await csvDrawer.getByRole("button", { name: "Review" }).click();
    await csvDrawer.getByRole("button", { name: "Post" }).click();
    await expect(csvDrawer).toBeHidden();

    await page.goto(`/ledger/bank-accounts/${bankId}`);
    const row = page.getByRole("row").filter({ hasText: "Synthetic unmatched phase45 fee" }).or(
      page.getByRole("listitem").filter({ hasText: "Synthetic unmatched phase45 fee" }),
    );
    await expect(row.first()).toBeVisible();
    const suggestions = row.first().getByRole("button", { name: "Suggestions" });
    const manual = row.first().getByRole("button", { name: "Manual match" });
    const create = row.first().getByRole("button", { name: "Create entry" });
    await expect(suggestions.or(manual).or(create).first()).toBeVisible();
    const rowBox = await row.first().boundingBox();
    const actionBox = await suggestions.or(manual).or(create).first().boundingBox();
    expect(rowBox && actionBox).toBeTruthy();
    expect(actionBox!.y).toBeGreaterThanOrEqual(rowBox!.y - 2);
    expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(rowBox!.y + rowBox!.height + 8);
  });
});
