import { expect, test } from "@playwright/test";
import {
  APP_VIEWS,
  assertNoClientErrors,
  assertNoHorizontalOverflow,
  fileContains,
  gotoHash,
  monitorPage,
  readClientSources,
} from "./helpers.ts";
import { openMap, zone } from "./map-helpers.ts";

async function mapThemeTokens(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const button = [...document.querySelectorAll("button")].find(
      (el) => el.textContent === "Offline Grid",
    );
    const label = document.querySelector(".map-zone-label");
    const occupied = document.querySelector('path[aria-label*="OCCUPIED"]');
    return {
      bg: root.getPropertyValue("--bg").trim(),
      occupiedStroke: root.getPropertyValue("--map-occupied-stroke").trim(),
      vacantStroke: root.getPropertyValue("--map-vacant-stroke").trim(),
      retiredStroke: root.getPropertyValue("--map-retired-stroke").trim(),
      labelBg: root.getPropertyValue("--map-label-bg").trim(),
      labelFg: root.getPropertyValue("--map-label-fg").trim(),
      gridBg: root.getPropertyValue("--map-grid-bg").trim(),
      buttonBg: button ? getComputedStyle(button).backgroundColor : "",
      buttonFg: button ? getComputedStyle(button).color : "",
      badgeBg: label ? getComputedStyle(label).backgroundColor : "",
      badgeFg: label ? getComputedStyle(label).color : "",
      overlayStroke: occupied ? occupied.getAttribute("stroke") || getComputedStyle(occupied).stroke : "",
    };
  });
}

test.describe("AC-9 map theme, source safety, overflow, and Phase 1 coverage", () => {
  test("Default and High Contrast restyle map controls, badges, and overlays", async ({ page }) => {
    const monitor = monitorPage(page);
    await openMap(page);
    await expect(zone(page, "South half, OCCUPIED · Example Logistics Inc")).toBeVisible();

    const before = await mapThemeTokens(page);
    expect(before.occupiedStroke).not.toEqual("");
    expect(before.labelBg).not.toEqual("");
    expect(before.gridBg).not.toEqual("");
    expect(before.overlayStroke).not.toEqual("");

    await page.getByLabel("Theme").selectOption("high-contrast");
    await expect.poll(async () => (await mapThemeTokens(page)).occupiedStroke).not.toEqual(before.occupiedStroke);
    const high = await mapThemeTokens(page);
    expect(high.bg).not.toEqual(before.bg);
    expect(high.vacantStroke).not.toEqual(before.vacantStroke);
    expect(high.retiredStroke).not.toEqual(before.retiredStroke);
    expect(high.labelBg).not.toEqual(before.labelBg);
    expect(high.labelFg).not.toEqual(before.labelFg);
    expect(high.gridBg).not.toEqual(before.gridBg);
    expect(high.buttonBg).not.toEqual(before.buttonBg);
    expect(high.buttonFg).not.toEqual(before.buttonFg);
    expect(high.badgeBg).not.toEqual(before.badgeBg);
    expect(high.badgeFg).not.toEqual(before.badgeFg);
    expect(high.overlayStroke).not.toEqual(before.overlayStroke);

    await page.getByLabel("Theme").selectOption("default");
    await expect.poll(async () => (await mapThemeTokens(page)).occupiedStroke).toEqual(before.occupiedStroke);
    const restored = await mapThemeTokens(page);
    expect(restored.buttonBg).toEqual(before.buttonBg);
    expect(restored.badgeBg).toEqual(before.badgeBg);
    expect(restored.overlayStroke).toEqual(before.overlayStroke);

    assertNoClientErrors(monitor);
  });

  test("first-party client source under public/ contains no innerHTML, insertAdjacentHTML, or document.write", () => {
    const sources = readClientSources("public").filter((path) => !path.split(/[\\/]/).includes("vendor"));
    expect(sources.some((path) => path.replaceAll("\\", "/").includes("js/map/"))).toBeTruthy();
    expect(sources.length).toBeGreaterThan(0);
    const forbidden = ["innerHTML", "insertAdjacentHTML", "document.write"];
    const hits: string[] = [];
    for (const path of sources) {
      for (const needle of forbidden) {
        if (fileContains(path, needle)) {
          hits.push(`${path}: ${needle}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  test("#/map and all Phase 1 views have zero horizontal overflow at 1280x800 and 390x844", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Lease agreement: Alex Tenant/ }).click();
    await expect(page).toHaveURL(/#\/agreements\//);
    const agreementHash = new URL(page.url()).hash;

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      for (const hash of [...APP_VIEWS, "#/map", agreementHash]) {
        await gotoHash(page, hash);
        if (hash === "#/map") {
          await page.locator("#map-canvas").waitFor();
        }
        await assertNoHorizontalOverflow(page);
      }
    }

    assertNoClientErrors(monitor);
  });
});
