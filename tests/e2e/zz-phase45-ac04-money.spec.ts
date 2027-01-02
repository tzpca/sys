import { expect, test } from "@playwright/test";
import { addUtcDays, firstOfUtcMonthOffset, utcToday } from "../date-helpers";
import { ensureOwnerAdmin, uniqueLabel } from "./helpers";
import { setupLedger } from "./ledger-helpers";
import {
  approveCurrentReview,
  continueReview,
  fillExtractedDetails,
  openTriageReview,
  uploadViaApi,
} from "./vault-helpers";
import { prepareDesktop } from "./phase45-helpers";

test.describe("Phase 4.5 AC-4 currency input stores integer cents and reports stay readable", () => {
  test("creates, amends, allocates, and expenses 1,500.00 as 150000 cents", async ({ page }) => {
    test.setTimeout(180000);
    await prepareDesktop(page);
    await setupLedger(page);
    await ensureOwnerAdmin(page);
    const today = utcToday();
    const periodStart = firstOfUtcMonthOffset(today, 0);
    const startDate = addUtcDays(today, -30);
    const endDate = addUtcDays(today, 180);
    const amendDate = addUtcDays(today, -20);

    const entityName = uniqueLabel("QA Money Entity");
    const assetName = uniqueLabel("QA Money Asset");
    const partyName = uniqueLabel("QA Money Party");
    const spaceCode = `QM-${Date.now().toString(36).slice(-4).toUpperCase()}`;

    const entity = (await (
      await page.request.post("/api/v1/entities", { data: { legalName: entityName } })
    ).json()) as { id: string };
    const asset = (await (
      await page.request.post("/api/v1/assets", {
        data: { holdingEntityId: entity.id, name: assetName, address: "Sample Money Campus", assetClass: "commercial" },
      })
    ).json()) as { id: string };
    const space = (await (
      await page.request.post("/api/v1/spaces", {
        data: {
          assetId: asset.id,
          code: spaceCode,
          name: "QA Money Suite",
          spaceType: "commercial",
          areaSqFt: 800,
          isExclusive: true,
          effectiveFrom: "2026-01-01",
        },
      })
    ).json()) as { id: string };
    const party = (await (
      await page.request.post("/api/v1/parties", {
        data: {
          kind: "organization",
          displayName: partyName,
          email: `qa.money.${Date.now()}@example.com`,
          roles: [{ role: "occupant", holdingEntityId: entity.id }],
        },
      })
    ).json()) as { id: string };

    await page.goto("/agreements");
    await page.getByRole("button", { name: "New Agreement" }).click();
    const stepper = page.locator(".drawer");
    await stepper.locator("label").filter({ hasText: /^Holding Entity/ }).locator("select").selectOption({ label: entityName });
    await stepper.getByLabel(new RegExp(`${spaceCode} QA Money Suite`)).check();
    await stepper.getByRole("button", { name: "Next" }).click();
    await stepper.locator("label").filter({ hasText: new RegExp(`^${partyName}`) }).locator("select").selectOption("occupant");
    await stepper.getByRole("button", { name: "Next" }).click();
    await stepper.getByLabel("Start date").fill(startDate);
    await stepper.getByLabel("End date").fill(endDate);
    await stepper.getByLabel("Base rent (CAD)").fill("1,500.00");
    await stepper.getByLabel("Deposit (CAD)").fill("1,500.00");
    await stepper.getByRole("button", { name: "Review" }).click();
    await stepper.getByRole("button", { name: "Activate" }).click();
    await expect(page).toHaveURL(/\/agreements\/[0-9a-f-]+$/);
    const agreementId = page.url().split("/agreements/")[1]!;
    const created = (await (await page.request.get(`/api/v1/agreements/${agreementId}`)).json()) as {
      currentVersion: { baseRentCents: number; depositCents: number };
    };
    expect(created.currentVersion.baseRentCents).toBe(150000);
    expect(created.currentVersion.depositCents).toBe(150000);

    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Renew or Escalate" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Next" }).click();
    await page.locator(".drawer").getByLabel("Effective date").fill(amendDate);
    await page.locator(".drawer").locator("label").filter({ hasText: /^Amendment type/ }).locator("select").selectOption("escalation");
    await page.locator(".drawer").getByLabel("Updated rent (CAD)").fill("1,500.00");
    await page.locator(".drawer").getByLabel("Reason").fill("QA money amend");
    await page.locator(".drawer").getByRole("button", { name: "Review" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Confirm Amendment" }).click();
    const amended = (await (await page.request.get(`/api/v1/agreements/${agreementId}`)).json()) as {
      currentVersion: { baseRentCents: number };
    };
    expect(amended.currentVersion.baseRentCents).toBe(150000);

    await page.goto("/ledger");
    await expect(page.getByRole("heading", { name: "Ledger" })).toBeVisible();
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    await expect(page.getByRole("button", { name: "Set up ledger" })).toBeVisible();
    await page.getByRole("button", { name: "Set up ledger" }).click();
    const setup = page.locator(".drawer").or(page.getByRole("dialog", { name: "Set up ledger" }));
    const setupEntity = setup.getByLabel("Holding Entity");
    if (await setupEntity.count()) {
      await setupEntity.selectOption({ label: entityName });
    }
    await setup.getByLabel("First period start").fill(periodStart);
    await setup.getByRole("button", { name: "Review" }).click();
    await setup.getByRole("button", { name: /Save|Post|Set up/ }).click();
    await expect(setup).toBeHidden();
    await page.reload();
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    const date = today;
    await page.getByRole("button", { name: "Post Charge" }).click();
    const charge = page.locator(".drawer");
    await charge.getByLabel("Charge type").selectOption("rent").catch(() => undefined);
    await charge.getByLabel("Service start").fill(date);
    await charge.getByLabel("Service end").fill(date);
    await charge.getByLabel("Due date").fill(date);
    const agreementSelect = charge.getByLabel("Agreement");
    if (await agreementSelect.count()) {
      const labels = await agreementSelect.locator("option").allTextContents();
      const match = labels.find((label) => label.includes(partyName) || label.includes("AGR-"));
      if (match) {
        await agreementSelect.selectOption({ label: match });
      }
    }
    await charge.getByLabel("Amount override (CAD)").fill("1,500.00");
    await charge.getByLabel("Override reason").fill("QA money charge");
    await charge.getByRole("button", { name: "Review" }).click();
    await charge.getByRole("button", { name: "Post" }).click();
    await expect(charge).toBeHidden();

    const charges = (await (await page.request.get("/api/v1/ledger/charges?limit=200")).json()) as {
      items: Array<{ id: string; amountCents?: number; originalCents?: number }>;
    };
    const posted = [...charges.items].reverse().find((item) => (item.amountCents ?? item.originalCents) === 150000);
    expect(posted, "charge stored 150000 cents").toBeTruthy();

    const fileName = uniqueLabel("qa-ac04-pay").replace(/\s+/g, "-") + ".pdf";
    await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName,
      marker: `${fileName} payment`,
      category: "cheque",
    });
    await openTriageReview(page, fileName);
    await fillExtractedDetails(page, {
      title: uniqueLabel("QA Money Cheque"),
      documentDate: date,
      reference: uniqueLabel("CHQ04").replace(/\s+/g, "-"),
    });
    await page.getByLabel("Amount (CAD)").fill("1,500.00");
    await continueReview(page);
    const category = page.getByLabel("Category");
    if (await category.count()) {
      await category.selectOption("cheque").catch(async () => {
        await category.selectOption({ label: "Cheque" });
      });
    }
    await continueReview(page);
    await page.getByRole("radio", { name: "Log a payment" }).check();
    const createdAgreement = (await (await page.request.get(`/api/v1/agreements/${agreementId}`)).json()) as { code: string };
    await page.getByLabel("Agreement").selectOption({ label: createdAgreement.code });
    await expect(page.getByText(/CAD 1,500.00|Unapplied credit remainder/).first()).toBeVisible();
    const allocation = page.getByLabel(/Allocate/i).first();
    if (await allocation.count()) {
      await allocation.fill("1,500.00");
    }
    await page.getByRole("button", { name: "Preview approval" }).click();
    await approveCurrentReview(page, /Approve/);
    const payments = (await (await page.request.get("/api/v1/ledger/payments?limit=200")).json()) as {
      items: Array<{ amountCents: number }>;
    };
    expect(payments.items.some((item) => item.amountCents === 150000)).toBeTruthy();

    await page.goto("/operations?section=work-orders");
    await page.getByRole("button", { name: "New work order" }).click();
    const wo = page.locator(".drawer");
    await wo.getByLabel("Asset").selectOption({ label: assetName });
    await wo.getByLabel("Title").fill(uniqueLabel("QA Money Work"));
    await wo.getByRole("button", { name: "Save" }).click();
    await expect(wo).toBeHidden();
    await page.getByRole("row").filter({ hasText: "QA Money Work" }).getByRole("link").first().click();
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Record or link expense" }).click();
    const expense = page.locator(".drawer");
    await expense.getByLabel("Account").selectOption({ index: 0 });
    await expense.getByLabel("Amount (CAD)").fill("1,500.00");
    await expense.getByLabel("Expense date").fill(date);
    await expense.getByRole("button", { name: "Review" }).click();
    await expense.getByRole("button", { name: /Save|Post|Record/ }).click();
    const expenses = (await (await page.request.get("/api/v1/ledger/expenses?limit=200")).json()) as {
      items: Array<{ amountCents: number }>;
    };
    expect(expenses.items.some((item) => item.amountCents === 150000)).toBeTruthy();

    await page.goto("/ledger");
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    for (const report of ["Profit & Loss", "NOI", "Cash flow", "Trial balance"]) {
        await page.getByRole("button", { name: report, exact: true }).click();
      await expect(page.getByRole("cell", { name: /Income|Debits|Cash inflow|Net operating income|NOI/ }).first()).toBeVisible();
      const text = await page.locator("body").innerText();
      expect(text).not.toMatch(/incomeCents|expenseCents|netCents/);
      if (report === "Profit & Loss") {
        await expect(page.getByRole("cell", { name: "Net income" })).toBeVisible();
        expect(await page.locator("body").innerText()).toMatch(/Income/);
        expect(await page.locator("body").innerText()).toMatch(/Expenses/);
      }
      if (report === "NOI") {
        await expect(page.getByRole("cell", { name: "Net operating income" })).toBeVisible();
      }
      if (report === "Cash flow") {
        await expect(page.getByText(/Cash inflow|Cash outflow|Net cash flow/).first()).toBeVisible();
      }
      if (report === "Trial balance") {
        await expect(page.getByRole("cell", { name: "Debits", exact: true })).toBeVisible();
        await expect(page.getByRole("cell", { name: "Credits", exact: true })).toBeVisible();
      }
      const groups = page.locator("section, article, .report-group, table, li");
      const groupCount = await groups.count();
      for (let index = 0; index < Math.min(groupCount, 30); index += 1) {
        const links = groups.nth(index).locator('a[href*="/ledger/entries/"]');
        if ((await links.count()) === 0) continue;
        await expect.poll(async () => {
          const pending = (await links.allTextContents()).map((label) => label.trim()).filter(Boolean);
          return pending.length > 0 && pending.every((label) => /JE-\d+/.test(label));
        }, { message: `${report} journal links show distinct entry numbers` }).toBeTruthy();
        const labels = (await links.allTextContents())
          .map((label) => label.trim())
          .filter(Boolean);
        const unique = new Set(labels);
        expect(unique.size, `${report} journal links in one group are deduplicated`).toBe(labels.length);
        for (const label of unique) {
          expect(label).toMatch(/JE-\d+/);
        }
      }
    }
  });
});
