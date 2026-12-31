import { expect, test } from "@playwright/test";
import {
  ASSET_A,
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  ensureOwnerAdmin,
  findByName,
} from "./helpers";
import { enterEditMode, mockAtlasTiles } from "./atlas-helpers";

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
] as const;

test.describe("AC-20 Atlas viewports, themes, keyboard, and mobile switch", () => {
  test("keeps Atlas, edit mode, and steppers usable without overflow or runtime errors", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await mockAtlasTiles(page);
    const guards = attachRuntimeGuards(page);
    const space = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "RES-2");

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      for (const theme of ["light", "dark"] as const) {
        await page.goto("/assets/atlas");
        await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
        const dark = await page.locator("html").getAttribute("data-theme");
        if (theme === "dark" && dark !== "dark") {
          await page.getByRole("button", { name: /dark theme/i }).click();
        }
        if (theme === "light" && dark === "dark") {
          await page.getByRole("button", { name: /light theme/i }).click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await assertNoHorizontalOverflow(page);

        if (viewport.width === 390) {
          await expect(page.getByRole("button", { name: /^(Map|List)$/ })).toBeVisible();
          await page.getByRole("button", { name: "List" }).click();
          await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();
          await page.getByRole("button", { name: "Map" }).click();
          await expect(page.getByRole("application", { name: "Portfolio atlas map" })).toBeVisible();
        }

        await enterEditMode(page);
        await expect(page.getByText("Editing map boundaries")).toBeVisible();
        await assertNoHorizontalOverflow(page);
        await page.getByRole("button", { name: "Discard" }).click();

        await page.goto(`/spaces/${space.id}`);
        await page.getByRole("button", { name: "Actions" }).click();
        await page.getByRole("button", { name: "Split space" }).click();
        await expect(page.locator(".drawer").getByRole("heading", { name: "Split space" })).toBeVisible();
        await assertNoHorizontalOverflow(page);
        await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();

        await page.getByRole("button", { name: "Actions" }).click();
        await page.getByRole("button", { name: "Merge with…" }).click();
        await expect(page.locator(".drawer").getByRole("heading", { name: "Merge spaces" })).toBeVisible();
        await assertNoHorizontalOverflow(page);
        await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
      }
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/assets?view=hierarchy");
    const dossier = page.getByRole("link", { name: /STE-100/ });
    await dossier.focus();
    await expect(dossier).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /STE-100/ })).toBeVisible();

    await page.goto("/assets?view=hierarchy");
    const viewOnMap = page.getByRole("row", { name: /STE-100/ }).getByRole("link", { name: "View on map" });
    await viewOnMap.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();

    expect(guards.pageErrors, guards.pageErrors.join("\n")).toEqual([]);
    expect(guards.consoleErrors.filter((text) => !/tile|Failed to load resource/i.test(text))).toEqual([]);
  });
});
