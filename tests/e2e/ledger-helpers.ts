import { expect, type Page } from "@playwright/test";
import {
  AGREEMENT_A,
  ENTITY_A,
  ensureOwnerAdmin,
  findByName,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers.js";

export const LEDGER_TABS = [
  "Journal",
  "Chart of Accounts",
  "Receivables",
  "Aging",
  "Expenses & Payables",
  "Security Deposits",
  "Bank Reconciliation",
  "Reports",
  "Periods",
] as const;

export const OPEN_PERIOD_START = new Date().toISOString().slice(0, 10);

export function drawer(page: Page) {
  return page.locator(".drawer");
}

export async function openLedger(page: Page): Promise<void> {
  await page.goto("/ledger");
  await waitForWorkspace(page);
  await expect(page.getByRole("heading", { name: "Ledger" })).toBeVisible();
}

export async function openLedgerTab(page: Page, name: string): Promise<void> {
  await openLedger(page);
  await page.getByRole("button", { name, exact: true }).click();
  await waitForWorkspace(page);
}

export async function openPeriodDate(page: Page): Promise<string> {
  const response = await page.request.get("/api/v1/ledger/periods?limit=50");
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { items: Array<{ startDate: string; status: string }> };
  const open = body.items.find((item) => item.status === "open") ?? body.items[0];
  expect(open, "open accounting period").toBeTruthy();
  return open!.startDate;
}

async function waitForLedgerReady(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Ledger" })).toBeVisible();
  await expect(page.getByText("Loading…")).toHaveCount(0);
}

export async function setupLedger(page: Page, periodStart = OPEN_PERIOD_START): Promise<void> {
  await ensureOwnerAdmin(page);
  await openLedger(page);
  await waitForLedgerReady(page);
  const existing = await page.request.get("/api/v1/ledger/accounts?limit=1");
  expect(existing.ok()).toBeTruthy();
  const existingBody = (await existing.json()) as { total: number };
  const setup = page.getByRole("button", { name: "Set up ledger" });
  if (existingBody.total === 0) {
    await expect(setup).toBeVisible();
    await setup.click();
    const panel = drawer(page);
    await expect(panel.getByRole("heading", { name: "Set up ledger" })).toBeVisible();
    const entitySelect = panel.getByLabel("Holding Entity");
    if (await entitySelect.count()) {
      const current = await entitySelect.inputValue();
      if (!current) {
        await entitySelect.selectOption({ index: 1 });
      }
    }
    await panel.getByLabel("First period start").fill(periodStart);
    await panel.getByRole("button", { name: "Review" }).click();
    await expect(panel.getByRole("button", { name: /Save|Post|Set up/ })).toBeVisible();
    await panel.getByRole("button", { name: /Save|Post|Set up/ }).click();
    await expect(panel).toBeHidden();
    await waitForLedgerReady(page);
  }
  await openLedgerTab(page, "Chart of Accounts");
  await waitForLedgerReady(page);
  await expect(page.getByRole("link", { name: "1000" })).toBeVisible();
}

export async function seededAgreement(page: Page): Promise<{ id: string; code: string }> {
  return findByName(page, "/api/v1/agreements?limit=200", "code", AGREEMENT_A);
}

export async function seededEntity(page: Page): Promise<{ id: string; legalName: string }> {
  return findByName(page, "/api/v1/entities?limit=200", "legalName", ENTITY_A);
}

export async function journalEntryCount(page: Page): Promise<number> {
  const response = await page.request.get("/api/v1/ledger/entries?limit=200");
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { total: number };
  return body.total;
}

export async function fillChargeDetails(
  page: Page,
  options: {
    chargeType?: string;
    serviceStart?: string;
    serviceEnd?: string;
    dueDate?: string;
    overrideCents?: string;
    overrideReason?: string;
  } = {},
): Promise<void> {
  const panel = drawer(page);
  const date = options.serviceStart ?? (await openPeriodDate(page));
  await expect(panel.getByRole("heading", { name: "Post Charge" })).toBeVisible();
  if (options.chargeType) {
    await panel.getByLabel("Charge type").selectOption(options.chargeType);
  }
  await panel.getByLabel("Service start").fill(date);
  await panel.getByLabel("Service end").fill(options.serviceEnd ?? date);
  await panel.getByLabel("Due date").fill(options.dueDate ?? date);
  if (options.overrideCents) {
    await panel.getByLabel("Amount override (CAD)").fill(options.overrideCents);
    await panel.getByLabel("Override reason").fill(options.overrideReason ?? "Synthetic QA override");
  }
}

export async function postChargeFromPreview(
  page: Page,
  options: {
    chargeType?: string;
    dueDate?: string;
    overrideCents?: string;
    overrideReason?: string;
  } = {},
): Promise<void> {
  await openLedger(page);
  await page.getByRole("button", { name: "Post Charge" }).click();
  await fillChargeDetails(page, options);
  const panel = drawer(page);
  await panel.getByRole("button", { name: "Review" }).click();
  await expect(panel.getByText(/debit/i).first()).toBeVisible();
  await expect(panel.getByText(/credit/i).first()).toBeVisible();
  await panel.getByRole("button", { name: "Post" }).click();
  await expect(panel).toBeHidden();
}

export async function firstChargeId(page: Page, chargeType: string): Promise<string> {
  const response = await page.request.get("/api/v1/ledger/charges?limit=200");
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { items: Array<{ id: string; chargeType: string }> };
  const openMatch = [...body.items].reverse().find((item) => item.chargeType === chargeType && (item as { openCents?: number }).openCents !== 0);
  const match = openMatch ?? [...body.items].reverse().find((item) => item.chargeType === chargeType);
  expect(match, `charge ${chargeType}`).toBeTruthy();
  return match!.id;
}

export function chequeReference(): string {
  return uniqueLabel("CHQ").replace(/\s+/g, "-");
}

export async function assertViewingScreenHasNoMutationControls(page: Page): Promise<void> {
  const mutation = page.locator(
    [
      "main input:not([type=hidden])",
      "main textarea",
      "main select",
      ".content input:not([type=hidden])",
      ".content textarea",
      ".content select",
    ].join(", "),
  );
  const count = await mutation.count();
  for (let index = 0; index < count; index += 1) {
    const control = mutation.nth(index);
    const tag = await control.evaluate((el) => el.tagName);
    const label = ((await control.evaluate((el) => el.closest("label")?.textContent ?? el.getAttribute("aria-label") ?? "")) ?? "").toLowerCase();
    const filterLike = /filter|holding entity|agreement|portfolio|asset|space|party|as of|date range|search|general ledger account/.test(label);
    expect(filterLike, `viewing screen has mutation control ${tag} labeled "${label}"`).toBeTruthy();
  }
  await expect(page.getByRole("button", { name: /^Save$/i })).toHaveCount(0);
  await expect(page.locator("textarea")).toHaveCount(0);
}

export async function assertFinancialDossierChrome(page: Page): Promise<void> {
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
  await expect(page.getByRole("heading").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Actions" })).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Activity", exact: true }).or(page.getByText(/Activity|No activity recorded yet|audit/i)),
  ).toBeVisible();
  await expect(page.locator("input, textarea, select")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Save$/i })).toHaveCount(0);
}

export async function ensureBankAccount(page: Page, last4 = "4242"): Promise<string> {
  const existing = (await (await page.request.get("/api/v1/ledger/bank-accounts?limit=50")).json()) as {
    items: Array<{ id: string; last4: string | null }>;
  };
  const match = existing.items.find((item) => item.last4 === last4);
  if (match) {
    return match.id;
  }
  await openLedgerTab(page, "Bank Reconciliation");
  await page.getByRole("button", { name: "Add bank account" }).click();
  const panel = drawer(page);
  await expect(panel).toBeVisible();
  await panel.getByLabel("Display name").fill("Sample Operating");
  await panel.getByLabel("Last 4 digits").fill(last4);
  await panel.getByLabel("Cash account").selectOption({ index: 0 });
  await panel.getByRole("button", { name: "Review" }).click();
  await panel.getByRole("button", { name: /Save|Post|Create/ }).click();
  await expect(panel).toBeHidden();
  const created = (await (await page.request.get("/api/v1/ledger/bank-accounts?limit=50")).json()) as {
    items: Array<{ id: string; last4: string | null }>;
  };
  const bank = created.items.find((item) => item.last4 === last4);
  expect(bank, "created bank account").toBeTruthy();
  return bank!.id;
}
