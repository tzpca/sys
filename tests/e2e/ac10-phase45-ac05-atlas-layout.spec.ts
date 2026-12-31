import { expect, test } from "@playwright/test";
import { ensureOwnerAdmin, uniqueLabel } from "./helpers";
import { blockAtlasTiles, createAsset, mockAtlasTiles, northEntityId } from "./atlas-helpers";
import { atlasLayoutMetrics, prepareDesktop } from "./phase45-helpers";

test.describe("Phase 4.5 AC-5 Atlas map size, side panel, and unlocated heading", () => {
  test("keeps the map and fallback large, the side panel compact, and the unlocated heading conditional", async ({
    page,
  }) => {
    test.setTimeout(90000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);

    await page.goto("/assets/atlas");
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.locator(".atlas-map")).toBeVisible();
    const browse = await atlasLayoutMetrics(page);
    expect(browse.mapHeight).toBeGreaterThanOrEqual(560);
    expect(browse.mapRatio).toBeGreaterThanOrEqual(0.68);
    await expect(page.getByRole("heading", { name: "Without a map location" })).toHaveCount(0);

    const panel = page.locator(".atlas-layout").locator(":scope > *").nth(1);
    const overflow = await panel.evaluate((root) => {
      const box = root.getBoundingClientRect();
      return [...root.querySelectorAll("button, a, .badge")].flatMap((el) => {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const wraps = style.whiteSpace !== "nowrap" && rect.height > 36;
        const spills = rect.right > box.right + 1 || rect.left < box.left - 1;
        return wraps || spills ? [`${el.textContent?.trim()} wrap=${style.whiteSpace} h=${Math.round(rect.height)}`] : [];
      });
    });
    expect(overflow, "side-panel buttons and badges stay compact").toEqual([]);

    await blockAtlasTiles(page);
    await page.goto("/assets/atlas");
    await expect(page.locator(".atlas-fallback")).toBeVisible();
    const fallback = await atlasLayoutMetrics(page);
    expect(fallback.mapHeight).toBeGreaterThanOrEqual(560);
    expect(fallback.mapRatio).toBeGreaterThanOrEqual(0.68);

    await mockAtlasTiles(page);
    const entityId = await northEntityId(page);
    const unlocatedName = uniqueLabel("QA Unlocated Atlas Fixture");
    const created = await createAsset(page.request, entityId, unlocatedName);
    await page.goto("/assets/atlas");
    await expect(page.getByRole("heading", { name: "Without a map location" })).toBeVisible();
    await expect(page.getByRole("link", { name: unlocatedName }).first()).toBeVisible();
    expect(created.id).toBeTruthy();
  });
});
