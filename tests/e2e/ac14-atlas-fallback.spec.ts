import { expect, test } from "@playwright/test";
import { ASSET_A, ensureOwnerAdmin } from "./helpers";
import { blockAtlasTiles, mockAtlasTiles, openAtlasFromAssets } from "./atlas-helpers";

test.describe("AC-14 Atlas tile fallback and Retry", () => {
  test("shows the failure banner, fallback canvas, linked list, and restores the map after Retry", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    await blockAtlasTiles(page);
    await openAtlasFromAssets(page);

    await expect(
      page.getByText("Map tiles could not be loaded. Showing saved boundaries and the property list."),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Saved boundaries" })).toBeVisible();
    await expect(page.locator(".atlas-fallback polygon, .atlas-fallback circle").first()).toBeVisible();
    await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();
    await page.getByRole("link", { name: ASSET_A }).click();
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();

    await page.goto("/assets/atlas");
    await expect(
      page.getByText("Map tiles could not be loaded. Showing saved boundaries and the property list."),
    ).toBeVisible({ timeout: 15000 });

    await page.unroute(/tile\.openstreetmap\.org|server\.arcgisonline\.com/);
    await mockAtlasTiles(page);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("application", { name: "Portfolio atlas map" })).toBeVisible();
    await expect(
      page.getByText("Map tiles could not be loaded. Showing saved boundaries and the property list."),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();
  });
});
