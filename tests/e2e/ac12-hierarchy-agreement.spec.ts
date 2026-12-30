import { expect, test } from "@playwright/test";
import { assertNoClientErrors, gotoHash, monitorPage } from "./helpers.ts";

test.describe("AC-12 hierarchy and agreement detail", () => {
  test("shows the entity-property-space-lease tree with active and retired text status", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");

    await expect(page.getByRole("heading", { name: "Hierarchy" })).toBeVisible();
    await expect(page.getByText("Entity: North Holdings")).toBeVisible();
    await expect(page.getByText("Property: Harbor Warehouse (commercial)")).toBeVisible();
    await expect(page.getByText("Property: Maple Court (residential)")).toBeVisible();

    const retired = page.getByRole("row", { name: /Main floor/ });
    await expect(retired).toContainText("Retired");
    await expect(retired).toContainText("2025-06-01");
    await expect(retired).toContainText("Open warehouse floor");

    const north = page.getByRole("row", { name: /North half/ });
    await expect(north).toContainText("Active");
    await expect(north).toContainText("North warehouse bay");

    const south = page.getByRole("row", { name: /South half/ });
    await expect(south).toContainText("Active");
    await expect(page.getByRole("row", { name: /Lease agreement: Example Logistics Inc/ }).first()).toBeVisible();
    await expect(page.getByRole("row", { name: /Lease agreement: Alex Tenant/ })).toBeVisible();

    assertNoClientErrors(monitor);
  });

  test("clicking a leased space or lease row opens the agreement and reload keeps it", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");

    await page.getByRole("row", { name: /South half/ }).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    const agreementUrl = page.url();
    await expect(page.getByRole("heading", { name: "Agreement" })).toBeVisible();
    await expect(page.getByText("Corporation: Example Logistics Inc")).toBeVisible();
    await expect(page.getByText("Riley Contact")).toBeVisible();
    await expect(page.getByText("South half")).toBeVisible();
    await expect(page.getByText("Spot 12")).toBeVisible();
    await expect(page.getByText("Type: Month-to-month")).toBeVisible();
    await expect(page.getByText("CAM/NNN pass-through: yes")).toBeVisible();
    await expect(page.getByText("Example Mutual")).toBeVisible();
    await expect(page.getByText("POL-200")).toBeVisible();
    await expect(page.getByRole("row", { name: /CHQ-2001/ })).toContainText("NSF");
    await expect(page.getByText("Security deposits")).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(agreementUrl);
    await expect(page.getByText("Corporation: Example Logistics Inc")).toBeVisible();
    await expect(page.getByText("Type: Month-to-month")).toBeVisible();

    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Lease agreement: Alex Tenant/ }).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    const alexUrl = page.url();
    await expect(page.getByText("Individual: Alex Tenant")).toBeVisible();
    await expect(page.getByText("Sam Guarantor")).toBeVisible();
    await expect(page.getByText("Unit A")).toBeVisible();
    await expect(page.getByText("Type: Fixed")).toBeVisible();
    await expect(page.getByText("Renewal notice days: 60")).toBeVisible();
    await expect(page.getByText("Termination notice days: 30")).toBeVisible();
    await expect(page.getByText("CAM/NNN pass-through: no")).toBeVisible();
    await expect(page.getByText("2026-01-01: CAD 1,300.00")).toBeVisible();
    await expect(page.getByText("POL-100")).toBeVisible();
    await expect(page.getByRole("row", { name: /ET-1001/ })).toContainText("Paid");
    await expect(page.getByRole("row", { name: /CHQ-1002/ })).toContainText("Partial");
    await expect(page.getByRole("row", { name: /CAD 1,250.00/ }).filter({ hasText: "Held" })).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(alexUrl);
    await expect(page.getByText("Individual: Alex Tenant")).toBeVisible();
    await expect(page.getByText("Held")).toBeVisible();

    assertNoClientErrors(monitor);
  });

  test("a space with no lease shows the empty agreement message", async ({ page }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Bay 1/ }).click();
    await expect(page).toHaveURL(/#\/agreements\//);
    await expect(page.getByText("No agreement for this space.")).toBeVisible();
    assertNoClientErrors(monitor);
  });
});
