import { expect, test } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  OPERATOR,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers";
import { setupLedger } from "./ledger-helpers";
import { addUtcDays, openOperations, utcToday } from "./vault-helpers";

test.describe("AC-18 Manager work orders, maintenance, and inspections", () => {
  test("creates and completes operations records reachable from related dossiers", async ({ page }) => {
    test.setTimeout(90000);
    await setupLedger(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    const asset = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    const agreement = await findByName<{ id: string }>(page, "/api/v1/agreements?limit=200", "code", AGREEMENT_A);
    const woTitle = uniqueLabel("QA Latch Work");
    const scheduleTitle = uniqueLabel("QA Filter Schedule");

    await openOperations(page, "work-orders");
    await page.getByRole("button", { name: "New work order" }).click();
    const woDrawer = page.locator(".drawer");
    await expect(woDrawer.getByRole("heading", { name: "Create work order" })).toBeVisible();
    await woDrawer.getByLabel("Asset").selectOption({ label: ASSET_A });
    await woDrawer.getByLabel("Title").fill(woTitle);
    await woDrawer.getByRole("button", { name: "Save" }).click();
    await expect(woDrawer).toBeHidden();
    await waitForWorkspace(page);
    await page.getByRole("row").filter({ hasText: woTitle }).getByRole("link").click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: new RegExp(woTitle) })).toBeVisible();

    await page.getByRole("button", { name: "Actions" }).click();
    const assignAction = page.getByRole("button", { name: "Assign", exact: true });
    await expect(assignAction, "Manager can assign a work order").toBeVisible();
    await assignAction.click();
    const assignDrawer = page.locator(".drawer");
    await expect(assignDrawer.getByRole("heading", { name: "Assign work order" })).toBeVisible();
    await assignDrawer.getByLabel("Assign to me").check();
    await assignDrawer.getByRole("button", { name: "Review" }).click();
    await assignDrawer.getByRole("button", { name: /Save|Assign/ }).click();
    await expect(assignDrawer).toBeHidden();
    await expect(page.getByText("Assignee: Unassigned")).toHaveCount(0);

    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Start" }).click();
    await waitForWorkspace(page);
    await expect(page.getByText("In progress")).toBeVisible();

    await page.getByRole("button", { name: "Actions" }).click();
    const linkExpense = page.getByRole("button", { name: "Record or link expense" });
    await expect(linkExpense, "Manager can link a work-order expense").toBeVisible();
    await linkExpense.click();
    const expenseDrawer = page.locator(".drawer");
    await expect(expenseDrawer.getByRole("heading", { name: "Record or link expense" })).toBeVisible();
    await expenseDrawer.getByLabel("Account").selectOption({ index: 0 });
    await expenseDrawer.getByLabel("Amount (CAD)").fill("45.00");
    await expenseDrawer.getByLabel("Expense date").fill(utcToday());
    await expenseDrawer.getByRole("button", { name: "Review" }).click();
    await expenseDrawer.getByRole("button", { name: /Save|Post|Record/ }).click();

    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Complete" }).click();
    await waitForWorkspace(page);
    await expect(page.getByText("Completed")).toBeVisible();

    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Operations" }).click();
    await expect(page.getByRole("link", { name: new RegExp(woTitle) })).toBeVisible();

    await openOperations(page, "maintenance");
    const createSchedule = page.getByRole("button", { name: "New schedule" });
    await expect(createSchedule, "Manager can create a preventive schedule").toBeVisible();
    await createSchedule.click();
    const scheduleDrawer = page.locator(".drawer");
    await expect(scheduleDrawer.getByRole("heading", { name: "Create schedule" })).toBeVisible();
    await scheduleDrawer.getByLabel("Asset").selectOption({ label: ASSET_A });
    await scheduleDrawer.getByLabel("Title").fill(scheduleTitle);
    await scheduleDrawer.getByLabel("Start date").fill(utcToday());
    await scheduleDrawer.getByLabel("Frequency").selectOption({ label: "Monthly" });
    await scheduleDrawer.getByLabel("Interval").fill("1");
    await scheduleDrawer.getByRole("button", { name: "Save" }).click();
    await expect(scheduleDrawer).toBeHidden();
    await expect(page.getByRole("link", { name: scheduleTitle })).toBeVisible();

    await page.getByRole("button", { name: "Review due maintenance" }).click();
    await expect(page.getByText(/work orders would be created/i)).toBeVisible();
    const beforeGenerate = await page.request.get("/api/v1/operations/work-orders?limit=200");
    const beforeTotal = ((await beforeGenerate.json()) as { total: number }).total;
    await page.getByRole("button", { name: "Create work orders" }).click();
    await waitForWorkspace(page);
    const afterGenerate = await page.request.get("/api/v1/operations/work-orders?limit=200");
    expect(((await afterGenerate.json()) as { total: number }).total).toBeGreaterThan(beforeTotal);

    await openOperations(page, "inspections");
    await page.getByRole("button", { name: "New inspection" }).click();
    const inspDrawer = page.locator(".drawer");
    await inspDrawer.getByLabel("Agreement").selectOption({ label: AGREEMENT_A });
    await inspDrawer.getByLabel("Type").selectOption({ label: "Move-in" });
    await inspDrawer.getByRole("button", { name: "Save" }).click();
    await expect(inspDrawer).toBeHidden();
    await page.getByRole("link", { name: "Move-in inspection" }).first().click();
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Actions" }).click();
    if (await page.getByRole("button", { name: "Start" }).isVisible()) {
      await page.getByRole("button", { name: "Start" }).click();
      await waitForWorkspace(page);
    }
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Complete" }).click();
    await waitForWorkspace(page);
    await expect(page.getByText("Completed")).toBeVisible();

    await openOperations(page, "inspections");
    await page.getByRole("button", { name: "New inspection" }).click();
    await inspDrawer.getByLabel("Agreement").selectOption({ label: AGREEMENT_A });
    await inspDrawer.getByLabel("Type").selectOption({ label: "Move-out" });
    const compare = inspDrawer.getByLabel("Compare to move-in inspection");
    await expect(compare, "Move-out inspection can be compared with a move-in inspection").toBeVisible();
    await compare.selectOption({ index: 1 });
    await inspDrawer.getByRole("button", { name: "Save" }).click();
    await page.getByRole("link", { name: "Move-out inspection" }).first().click();
    await waitForWorkspace(page);
    await expect(page.getByText(/unchanged|worsened|improved|added|removed|compar/i).first()).toBeVisible();
    await page.getByRole("button", { name: "Actions" }).click();
    if (await page.getByRole("button", { name: "Start" }).isVisible()) {
      await page.getByRole("button", { name: "Start" }).click();
      await waitForWorkspace(page);
      await page.getByRole("button", { name: "Actions" }).click();
    }
    await page.getByRole("button", { name: "Complete" }).click();
    await waitForWorkspace(page);
    await expect(page.getByText("Completed")).toBeVisible();

    await page.goto(`/agreements/${agreement.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Inspections" }).click();
    await expect(page.getByRole("link", { name: /Move-in inspection/ }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Move-out inspection/ }).first()).toBeVisible();

    void addUtcDays;
  });
});
