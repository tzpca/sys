import { expect, test } from "@playwright/test";
import { assertNoClientErrors, gotoHash, monitorPage } from "./helpers.ts";
import { openMap, zone } from "./map-helpers.ts";

async function zoneStyle(page: import("@playwright/test").Page, name: string) {
  return zone(page, name).evaluate((el) => ({
    dash: el.getAttribute("stroke-dasharray") || getComputedStyle(el).strokeDasharray,
    stroke: el.getAttribute("stroke") || getComputedStyle(el).stroke,
  }));
}

test.describe("AC-8 map status labels, styling, and click-through", () => {
  test("occupied, vacant, and retired zones show text labels and distinct dash styles", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await openMap(page);

    await expect(page.getByRole("tooltip", { name: "South half · OCCUPIED · Example Logistics Inc" })).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "North half · VACANT" })).toBeVisible();
    await expect(page.getByRole("tooltip", { name: "North acreage · OCCUPIED · 2 agreements" })).toBeVisible();
    await expect(page.getByText("OCCUPIED — solid outline")).toBeVisible();
    await expect(page.getByText("VACANT — dashed outline")).toBeVisible();
    await expect(page.getByText("RETIRED — dotted outline")).toBeVisible();

    const occupied = await zoneStyle(page, "South half, OCCUPIED · Example Logistics Inc");
    const vacant = await zoneStyle(page, "North half, VACANT");
    expect(occupied.dash).not.toEqual(vacant.dash);

    await page.locator("#map-filter-retired").check();
    await expect(page.getByRole("tooltip", { name: "Main floor · RETIRED" })).toBeVisible();
    await expect(zone(page, "Main floor, RETIRED")).toBeVisible();
    const retired = await zoneStyle(page, "Main floor, RETIRED");
    expect(retired.dash).not.toEqual(occupied.dash);
    expect(retired.dash).not.toEqual(vacant.dash);
    expect(new Set([occupied.dash, vacant.dash, retired.dash]).size).toBe(3);

    assertNoClientErrors(monitor);
  });

  test("one-agreement zone opens the same agreement screen as the Hierarchy table", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /South half/ }).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    const hierarchyHash = new URL(page.url()).hash;
    await expect(page.getByRole("heading", { name: "Agreement" })).toBeVisible();
    await expect(page.getByText("Corporation: Example Logistics Inc")).toBeVisible();

    await openMap(page);
    await zone(page, "South half, OCCUPIED · Example Logistics Inc").click();
    await expect(page).toHaveURL(new RegExp(`${hierarchyHash}$`));
    await expect(page.getByRole("heading", { name: "Agreement" })).toBeVisible();
    await expect(page.getByText("Corporation: Example Logistics Inc")).toBeVisible();
    await expect(page.getByText("South half")).toBeVisible();

    await page.getByRole("link", { name: "Map" }).click();
    await expect(page.locator("#map-canvas")).toHaveCount(1);
    await zone(page, "South half, OCCUPIED · Example Logistics Inc").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${hierarchyHash}$`));
    await expect(page.getByText("Corporation: Example Logistics Inc")).toBeVisible();

    assertNoClientErrors(monitor);
  });

  test("multi-agreement zone opens Choose agreement and picking one opens that agreement", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await openMap(page);
    await zone(page, "North acreage, OCCUPIED · 2 agreements").click();
    const chooser = page.getByRole("dialog", { name: "Choose agreement" });
    await expect(chooser).toBeVisible();
    await expect(chooser.getByRole("button", { name: /Casey Grower · active · 2025-03-01/ })).toBeVisible();
    await expect(
      chooser.getByRole("button", { name: /Example Logistics Inc · active · 2025-04-01/ }),
    ).toBeVisible();

    await chooser.getByRole("button", { name: "Close" }).click();
    await expect(chooser).toHaveCount(0);
    await expect(zone(page, "North acreage, OCCUPIED · 2 agreements")).toBeFocused();

    await zone(page, "North acreage, OCCUPIED · 2 agreements").click();
    await chooser.getByRole("button", { name: /Casey Grower/ }).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    await expect(page.getByText("Individual: Casey Grower")).toBeVisible();

    await page.getByRole("link", { name: "Hierarchy" }).click();
    await expect(page.getByRole("row", { name: /Lease agreement: Casey Grower/ })).toBeVisible();
    await page.getByRole("row", { name: /Lease agreement: Casey Grower/ }).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    await expect(page.getByText("Individual: Casey Grower")).toBeVisible();
    const caseyHash = new URL(page.url()).hash;

    await page.getByRole("link", { name: "Map" }).click();
    await expect(page.getByRole("heading", { name: "Map", exact: true })).toBeVisible();
    await expect(page.locator("#map-canvas")).toHaveCount(1);
    await zone(page, "North acreage, OCCUPIED · 2 agreements").focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Choose agreement" }).getByRole("button", { name: /Casey Grower/ }).click();
    await expect(page).toHaveURL(new RegExp(`${caseyHash}$`));

    assertNoClientErrors(monitor);
  });

  test("vacant zone opens its detail panel and navigation still works", async ({ page }) => {
    const monitor = monitorPage(page);
    await openMap(page);
    await zone(page, "North half, VACANT").click();
    await expect(page).toHaveURL(/#\/map/);
    await expect(page.getByText("Status: VACANT")).toBeVisible();
    await expect(page.getByText("North warehouse bay")).toBeVisible();
    await expect(page.locator("main")).toContainText(/Area: .+ sq ft · .+ acres · .+ m²/);
    await expect(page.getByRole("link", { name: "Create lease" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Vertices" }).nth(1)).toBeVisible();
    await expect(page.getByRole("button", { name: "Split Polygon" }).nth(1)).toBeVisible();

    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByRole("heading", { name: "Expected Rent" })).toBeVisible();
    await page.getByRole("link", { name: "Map" }).click();
    await expect(page.locator("#map-canvas")).toBeVisible();
    await zone(page, "Spot 13, VACANT").click();
    await expect(page.getByText("Status: VACANT")).toBeVisible();
    await page.getByRole("link", { name: "Create lease" }).click();
    await expect(page).toHaveURL(/#\/hierarchy/);
    await expect(page.getByRole("heading", { name: "Hierarchy" })).toBeVisible();

    assertNoClientErrors(monitor);
  });
});
