import { expect, test } from "@playwright/test";
import { OPERATOR, ensureOwnerAdmin, ensureRoleUsers, signIn, waitForWorkspace } from "./helpers";
import { assertNoPendingDocumentsPattern, openOperations, openVault } from "./vault-helpers";

test.describe("AC-21 Overview counts, destination lists, and restored filters", () => {
  test("matches labelled overview counts to lists and restores vault filters", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);

    await page.goto("/");
    await waitForWorkspace(page);
    await assertNoPendingDocumentsPattern(page);

    const overview = await page.request.get("/api/v1/overview");
    expect(overview.ok()).toBeTruthy();
    const phase4 = ((await overview.json()) as {
      phase4: {
        filesWaitingForReview: number;
        filesWaitingLabel: string;
        overdueWorkOrders: number;
        overdueWorkOrdersLabel: string;
        expiringOrExpiredCois: number;
        expiringOrExpiredCoisLabel: string;
        upcomingCriticalDates: number;
        upcomingCriticalDatesLabel: string;
      };
    }).phase4;

    await expect(page.getByRole("link", { name: phase4.filesWaitingLabel })).toBeVisible();
    await expect(page.getByRole("link", { name: phase4.overdueWorkOrdersLabel })).toBeVisible();
    await expect(page.getByRole("link", { name: phase4.expiringOrExpiredCoisLabel })).toBeVisible();
    await expect(page.getByRole("link", { name: phase4.upcomingCriticalDatesLabel })).toBeVisible();
    expect(phase4.filesWaitingLabel).toMatch(/uploaded files? waiting for your review/);
    expect(phase4.overdueWorkOrdersLabel).toMatch(/overdue work orders?/);
    expect(phase4.expiringOrExpiredCoisLabel).toMatch(/insurance certificate/);
    expect(phase4.upcomingCriticalDatesLabel).toMatch(/upcoming critical dates?/);

    await page.getByRole("link", { name: phase4.filesWaitingLabel }).click();
    await waitForWorkspace(page);
    await expect(page).toHaveURL(/\/vault/);
    const triage = await page.request.get("/api/v1/triage?reviewState=awaiting_review&limit=200");
    expect(((await triage.json()) as { total: number }).total).toBe(phase4.filesWaitingForReview);

    await page.goto("/");
    await waitForWorkspace(page);
    await page.getByRole("link", { name: phase4.overdueWorkOrdersLabel }).click();
    await waitForWorkspace(page);
    await expect(page).toHaveURL(/\/operations/);

    await page.goto("/");
    await waitForWorkspace(page);
    await page.getByRole("link", { name: phase4.expiringOrExpiredCoisLabel }).click();
    await waitForWorkspace(page);
    await expect(page).toHaveURL(/\/operations/);

    await openVault(page, "vault");
    await assertNoPendingDocumentsPattern(page);
    await page.getByLabel("Search documents").fill("Sample");
    await expect(page, "Vault search is stored in the URL").toHaveURL(/[?&]q=Sample/);
    await page.getByLabel("Status").selectOption("all");
    await expect(page).toHaveURL(/section=vault/);
    await expect(page).toHaveURL(/[?&]status=all/);
    await expect(page).toHaveURL(/[?&]q=Sample/);
    const filteredUrl = page.url();
    await page.goto("/");
    await waitForWorkspace(page);
    await page.goBack();
    await waitForWorkspace(page);
    await expect(page).toHaveURL(filteredUrl);
    await expect(page.getByLabel("Search documents")).toHaveValue("Sample");
    await page.reload();
    await waitForWorkspace(page);
    await expect(page.getByLabel("Search documents")).toHaveValue("Sample");
    await expect(page.getByLabel("Status")).toHaveValue("all");

    await openOperations(page, "work-orders");
    await assertNoPendingDocumentsPattern(page);
    const statusFilter = page.getByLabel(/Status/i);
    if (await statusFilter.isVisible()) {
      await statusFilter.selectOption("open");
      const opsUrl = page.url();
      await page.reload();
      await waitForWorkspace(page);
      await expect(page).toHaveURL(opsUrl);
      await expect(statusFilter).toHaveValue("open");
    }
  });
});
