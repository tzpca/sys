import { expect, test } from "@playwright/test";
import { assertNoClientErrors, monitorPage } from "./helpers.ts";
import { openMap, stubMapTiles, zone } from "./map-helpers.ts";

test.describe("AC-6 map view, basemaps, filters, and lists", () => {
  test("Map tab renders a self-hosted Leaflet map with mapped spaces and verbal-only list", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    const requested: string[] = [];
    page.on("request", (request) => {
      requested.push(request.url());
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/dashboard");
    await page.locator("main").waitFor();
    await page.getByRole("link", { name: "Map" }).click();
    await expect(page).toHaveURL(/#\/map/);
    await page.locator("#map-canvas").waitFor();

    await expect(page.locator('script[src="/vendor/leaflet/leaflet.js"]')).toHaveCount(1);
    await expect(page.locator('link[href="/vendor/leaflet/leaflet.css"]')).toHaveCount(1);
    const html = await page.content();
    expect(html).not.toMatch(/unpkg|cdnjs|jsdelivr|cdn\.leaflet|googleapis|openstreetmap/i);

    const leafletJs = await page.request.get("/vendor/leaflet/leaflet.js");
    const leafletCss = await page.request.get("/vendor/leaflet/leaflet.css");
    expect(leafletJs.ok()).toBeTruthy();
    expect(leafletCss.ok()).toBeTruthy();

    await expect(page.locator(".leaflet-container")).toBeVisible();
    await expect(page.getByRole("button", { name: "Offline Grid", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Street", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Satellite", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Offline Grid", exact: true }).click();
    await expect(page.locator("canvas.leaflet-tile").first()).toBeVisible();

    await expect(zone(page, "South half, OCCUPIED · Example Logistics Inc")).toBeVisible();
    await expect(zone(page, "North half, VACANT")).toBeVisible();
    await expect(zone(page, "North acreage, OCCUPIED · 2 agreements")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Mapped spaces" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Spaces without map geometry" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Bay 1 · industrial · VACANT" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Unit A · residential · OCCUPIED" })).toBeVisible();

    const external = requested.filter((url) => {
      const parsed = new URL(url);
      return parsed.protocol.startsWith("http") && parsed.hostname !== "127.0.0.1";
    });
    expect(external, "map view must not request external CDNs or tiles by default").toEqual([]);
    assertNoClientErrors(monitor);
  });

  test("Street, Satellite, and Offline Grid switch when tile requests are stubbed", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await stubMapTiles(page);
    await openMap(page);

    await expect(page.getByRole("button", { name: "Street", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Satellite", exact: true })).toBeEnabled();

    await page.getByRole("button", { name: "Street", exact: true }).click();
    await expect(page.locator(".leaflet-control-attribution")).toContainText("Street");
    await expect(page.locator("img.leaflet-tile").first()).toBeVisible();

    await page.getByRole("button", { name: "Satellite", exact: true }).click();
    await expect(page.locator(".leaflet-control-attribution")).toContainText("Satellite");
    await expect(page.locator("img.leaflet-tile").first()).toBeVisible();

    await page.getByRole("button", { name: "Offline Grid", exact: true }).click();
    await expect(page.locator(".leaflet-control-attribution")).toContainText("Offline Grid");
    await expect(page.locator("canvas.leaflet-tile").first()).toBeVisible();

    assertNoClientErrors(monitor);
  });

  test("failed Street tiles fall back to Offline Grid with the required message", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => {
      pageErrors.push(String(error));
    });
    await page.route("**/api/v1/map/config", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          streetTileUrl: "https://tiles.example.com/street/{z}/{x}/{y}.png",
          satelliteTileUrl: "https://tiles.example.com/sat/{z}/{x}/{y}.png",
          defaultCenter: [12.340666666666666, 56.78130000000001],
          defaultZoom: 16,
          defaultBasemap: "street",
        }),
      });
    });
    await page.route("https://tiles.example.com/**", async (route) => {
      await route.fulfill({ status: 503, body: "unavailable" });
    });

    await openMap(page);
    await expect(page.locator("#map-status")).toHaveText(
      "Basemap tiles unavailable — showing Offline Grid.",
    );
    await expect(page.locator(".leaflet-control-attribution")).toContainText("Offline Grid");
    await expect(page.locator("canvas.leaflet-tile").first()).toBeVisible();
    expect(pageErrors, "page errors").toEqual([]);
  });

  test("Entity, Property, Space Type, and Show Retired Splits filters apply", async ({ page }) => {
    const monitor = monitorPage(page);
    await openMap(page);

    await page.locator("#map-filter-space-type").selectOption("parking");
    await expect(zone(page, "Spot 12, OCCUPIED · Example Logistics Inc")).toBeVisible();
    await expect(zone(page, "Spot 13, VACANT")).toBeVisible();
    await expect(zone(page, "South half, OCCUPIED · Example Logistics Inc")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Bay 1 · industrial · VACANT" })).toHaveCount(0);

    await page.locator("#map-filter-space-type").selectOption("");
    await page.locator("#map-filter-property").selectOption({ label: "Harbor Warehouse" });
    await expect(zone(page, "Harbor Warehouse, property boundary")).toBeVisible();
    await expect(zone(page, "North half, VACANT")).toBeVisible();
    await expect(zone(page, "South half, OCCUPIED · Example Logistics Inc")).toBeVisible();
    await expect(zone(page, "Spot 12, OCCUPIED · Example Logistics Inc")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Unit A · residential · OCCUPIED" })).toHaveCount(0);

    await page.locator("#map-filter-property").selectOption({ label: "All properties" });
    await page.locator("#map-filter-entity").selectOption({ label: "North Holdings" });
    await expect(zone(page, "River Field, property boundary")).toBeVisible();
    await expect(page.getByRole("button", { name: "Bay 1 · industrial · VACANT" })).toBeVisible();

    await page.locator("#map-filter-entity").selectOption({ label: "All entities" });
    await expect(zone(page, "Main floor, RETIRED")).toHaveCount(0);
    await page.locator("#map-filter-retired").check();
    await expect(zone(page, "Main floor, RETIRED")).toBeVisible();
    await expect(page.getByRole("button", { name: "Main floor · RETIRED" })).toBeVisible();
    await page.locator("#map-filter-retired").uncheck();
    await expect(zone(page, "Main floor, RETIRED")).toHaveCount(0);

    assertNoClientErrors(monitor);
  });
});
