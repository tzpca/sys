import { expect, test } from "@playwright/test";
import { ASSET_A, ensureOwnerAdmin, findByName } from "./helpers";
import { prepareDesktop } from "./phase45-helpers";

test.describe("Phase 4.5 AC-13 parent occupancy presentation", () => {
  test("shows mixed, full, vacant, and retired-excluded occupancy consistently", async ({ page }) => {
    test.setTimeout(90000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);

    const building = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "BLDG-A");
    const floor = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "FL-1");
    const vacant = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "OFF-1");
    const land = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "LAND-1");
    const asset = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);

    await page.goto("/assets?view=hierarchy");
    await expect(page.getByRole("link", { name: /BLDG-A/ })).toBeVisible();
    const hierarchy = await page.locator("body").innerText();
    expect(hierarchy).toMatch(/BLDG-A[\s\S]*Partially occupied/);
    expect(hierarchy).toMatch(/3 of 4 spaces occupied/);
    expect(hierarchy).toMatch(/FL-1[\s\S]*Occupied/);
    expect(hierarchy).toMatch(/2 of 2 spaces occupied/);
    expect(hierarchy).toMatch(/OFF-1[\s\S]*Vacant/);
    expect(hierarchy).toMatch(/LAND-1[\s\S]*Vacant/);
    expect(hierarchy).not.toMatch(/SPL-OLD/);

    await page.goto("/assets/atlas");
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.getByText("BLDG-A Sample Building")).toBeVisible();
    const atlas = await page.locator("body").innerText();
    expect(atlas).toMatch(/BLDG-A[\s\S]*Partially occupied/);
    expect(atlas).toMatch(/3 of 4 spaces occupied/);
    expect(atlas).toMatch(/FL-1[\s\S]*2 of 2 spaces occupied/);

    await page.goto("/agreements");
    await page.getByRole("button", { name: "Live Rent Roll" }).click();
    await expect(page.getByText("BLDG-A Sample Building")).toBeVisible();
    const rent = await page.locator("table").innerText();
    expect(rent).toMatch(/BLDG-A[\s\S]*Partially occupied/);
    expect(rent).toMatch(/3 of 4 spaces occupied/);
    expect(rent).toMatch(/FL-1[\s\S]*2 of 2 spaces occupied/);

    await page.goto(`/spaces/${building.id}`);
    await expect(page.getByRole("heading", { name: /BLDG-A/ })).toBeVisible();
    await expect(page.getByText(/Partially occupied/).first()).toBeVisible();
    const buildingText = await page.locator("body").innerText();
    expect(buildingText).toMatch(/Partially occupied/);
    expect(buildingText).toMatch(/3 of 4 spaces occupied/);

    await page.goto(`/spaces/${floor.id}`);
    await expect(page.getByText(/Occupied/).first()).toBeVisible();
    await expect(page.getByText(/2 of 2 spaces occupied/).first()).toBeVisible();

    await page.goto(`/spaces/${vacant.id}`);
    await expect(page.getByText(/Vacant/).first()).toBeVisible();

    await page.goto(`/spaces/${land.id}`);
    await expect(page.getByText(/Vacant/).first()).toBeVisible();

    const occupancyDefects: string[] = [];
    await page.goto(`/assets/${asset.id}`);
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();
    await expect(page.getByText("North Sample Holdings").first()).toBeVisible();
    const assetText = await page.locator("body").innerText();
    if (!/Partially occupied/.test(assetText) || !/3 of 4 spaces occupied/.test(assetText)) {
      occupancyDefects.push(`Asset dossier occupancy is not consistent: ${assetText.match(/Occupancy[\s\S]{0,80}/)?.[0] ?? "missing"}`);
    }

    await page.goto(`/assets/atlas?select=asset:${asset.id}`);
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.getByText("Harbor Sample Campus").first()).toBeVisible();
    const previewPanel = page.getByRole("heading", { name: "Harbor Sample Campus" }).locator("xpath=ancestor::*[self::aside or self::section or self::div][1]");
    const previewText = (await previewPanel.count())
      ? await previewPanel.innerText()
      : await page.locator("body").innerText();
    if (!/Partially occupied/.test(previewText) || /●\s*Occupied/.test(previewText)) {
      occupancyDefects.push(`Atlas property preview shows inconsistent occupancy: ${previewText.slice(0, 180)}`);
    }
    expect(occupancyDefects, occupancyDefects.join("\n")).toEqual([]);
  });
});
