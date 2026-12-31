import { expect, test } from "@playwright/test";
import { ASSET_A, ensureOwnerAdmin } from "./helpers";
import { blockAtlasTiles, mockAtlasTiles } from "./atlas-helpers";
import { prepareDesktop } from "./phase45-helpers";

const HARBOR_BOX = { minLng: -79.71, maxLng: -79.69, minLat: 43.48, maxLat: 43.5 };
const PRAIRIE_BOX = { minLng: -79.67, maxLng: -79.65, minLat: 43.6, maxLat: 43.62 };

function inBox(lng: number, lat: number, box: typeof HARBOR_BOX): boolean {
  return lng >= box.minLng && lng <= box.maxLng && lat >= box.minLat && lat <= box.maxLat;
}

function collectPoints(geometry: { type: string; coordinates: unknown }): Array<[number, number]> {
  if (geometry.type === "Point") {
    return [geometry.coordinates as [number, number]];
  }
  if (geometry.type === "Polygon") {
    return (geometry.coordinates as Array<Array<[number, number]>>)[0] ?? [];
  }
  return [];
}

test.describe("Phase 4.5 AC-18 on-land seed geometry and offline fallback", () => {
  test("shows both demo properties on land in Ontario on the map and the offline fallback", async ({ page }) => {
    test.setTimeout(90000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);

    const atlas = (await (await page.request.get("/api/v1/atlas?limit=50")).json()) as {
      features: Array<{
        geometry: { type: string; coordinates: unknown } | null;
        properties?: { name?: string; code?: string; kind?: string };
      }>;
    };

    const harbor = atlas.features.find((feature) => feature.properties?.name === ASSET_A);
    const prairie = atlas.features.find((feature) => feature.properties?.name === "Prairie Sample Yard");
    expect(harbor?.geometry, "Harbor Sample Campus geometry").toBeTruthy();
    expect(prairie?.geometry, "Prairie Sample Yard geometry").toBeTruthy();

    for (const [lng, lat] of collectPoints(harbor!.geometry!)) {
      expect(inBox(lng, lat, HARBOR_BOX), `Harbor point ${lng},${lat} inland Oakville`).toBeTruthy();
      expect(lat).toBeGreaterThan(43.45);
    }
    for (const [lng, lat] of collectPoints(prairie!.geometry!)) {
      expect(inBox(lng, lat, PRAIRIE_BOX), `Prairie point ${lng},${lat} inland Mississauga`).toBeTruthy();
      expect(lat).toBeGreaterThan(43.45);
    }

    await page.goto("/assets/atlas");
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.getByText(ASSET_A).first()).toBeVisible();
    await expect(page.getByText("Prairie Sample Yard").first()).toBeVisible();
    await expect(page.locator(".atlas-map")).toBeVisible();

    await blockAtlasTiles(page);
    await page.goto("/assets/atlas");
    await expect(page.locator(".atlas-fallback")).toBeVisible();
    await expect(page.getByRole("img", { name: "Saved boundaries" })).toBeVisible();
    await expect(page.getByText(ASSET_A).first()).toBeVisible();
    await expect(page.getByText("Prairie Sample Yard").first()).toBeVisible();

    await mockAtlasTiles(page);
  });
});
