import { expect, test } from "@playwright/test";
import { ASSET_A, ASSET_B, ENTITY_A, SPACE_A, ensureOwnerAdmin } from "./helpers";
import { mockAtlasTiles, openAtlasFromAssets } from "./atlas-helpers";

test.describe("AC-13 Atlas browse, layers, filters, and legend", () => {
  test("opens Atlas with Street tiles, Satellite switch, filters, legend, and no browse-mode editors", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    const tiles = await mockAtlasTiles(page);

    await openAtlasFromAssets(page);
    await expect(page.getByRole("button", { name: "Street" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Satellite" })).toBeVisible();
    await expect(page.getByText("© OpenStreetMap contributors")).toBeVisible();
    await expect.poll(() => tiles.some((url) => url.includes("tile.openstreetmap.org"))).toBeTruthy();
    expect(page.url()).not.toContain("layer=satellite");

    const legend = page.locator("p.legend");
    await expect(legend.getByText("Occupied")).toBeVisible();
    await expect(legend.getByText("Vacant")).toBeVisible();
    await expect(legend.getByText("Notice given")).toBeVisible();
    await expect(legend.getByText("Retired")).toBeVisible();
    await expect(page.getByText("● Occupied").first()).toBeVisible();
    await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();
    await expect(page.getByRole("link", { name: SPACE_A })).toBeVisible();

    await expect(page.getByRole("button", { name: "Edit Map Boundaries" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Draw boundary" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Place pin" })).toHaveCount(0);
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);

    await page.getByRole("button", { name: "Satellite" }).click();
    await expect(page).toHaveURL(/layer=satellite/);
    await expect.poll(() => tiles.some((url) => url.includes("arcgisonline.com"))).toBeTruthy();
    await expect(page.getByText(/Powered by Esri/)).toBeVisible();

    await page.getByRole("button", { name: "Street" }).click();
    await expect(page).not.toHaveURL(/layer=satellite/);
    await expect(page.getByText("© OpenStreetMap contributors")).toBeVisible();

    await page.getByLabel("Holding Entity").selectOption({ label: ENTITY_A });
    await expect(page).toHaveURL(/holdingEntityId=/);
    await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();
    await expect(page.getByRole("link", { name: ASSET_B })).toHaveCount(0);
    await expect(page.getByRole("link", { name: SPACE_A })).toBeVisible();

    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByLabel("Holding Entity")).toHaveValue("");
    await expect(page.getByRole("table").getByRole("link", { name: ASSET_B })).toBeVisible();
    await page.getByLabel("Space type").fill("parking");
    await expect(page.getByRole("link", { name: /PK-01/ })).toBeVisible();
    await expect(page.getByRole("link", { name: SPACE_A })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByLabel("Space type")).toHaveValue("");
    await page.getByLabel("Occupancy").selectOption("vacant");
    await expect(page.getByRole("link", { name: /PK-01/ })).toBeVisible();
    await expect(page.getByRole("link", { name: SPACE_A })).toHaveCount(0);

    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByRole("table").getByRole("link", { name: ASSET_A })).toBeVisible();
    await expect(page.getByRole("table").getByRole("link", { name: ASSET_B })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Without a map location" })).toBeVisible();
    await expect(page.getByRole("listitem").getByRole("link", { name: ASSET_B })).toBeVisible();
  });
});
