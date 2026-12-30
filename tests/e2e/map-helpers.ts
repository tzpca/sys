import { expect, type Page } from "@playwright/test";

export const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export async function openMap(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/map`);
  await page.locator("main").waitFor();
  await expect(page.getByRole("heading", { name: "Map", exact: true })).toBeVisible();
  await expect(page.locator("#map-canvas")).toHaveCount(1);
  await page.locator("#map-canvas").scrollIntoViewIfNeeded();
  await expect(page.locator("#map-canvas")).toBeVisible();
}

export function zone(page: Page, name: string) {
  return page.locator("#map-canvas").getByRole("button", { name });
}

export async function polygonBox(page: Page, name: string) {
  const box = await zone(page, name).boundingBox();
  expect(box, `polygon ${name} must be visible`).toBeTruthy();
  return box!;
}

export async function drawRectangle(
  page: Page,
  origin: { x: number; y: number },
  size: { width: number; height: number },
): Promise<void> {
  await page.locator("#map-canvas").scrollIntoViewIfNeeded();
  const points = [
    origin,
    { x: origin.x + size.width, y: origin.y },
    { x: origin.x + size.width, y: origin.y + size.height },
    { x: origin.x, y: origin.y + size.height },
  ];
  for (const point of points) {
    await page.mouse.click(point.x, point.y);
  }
}

export async function drawOnEmptyMapArea(page: Page): Promise<void> {
  const box = await page.locator("#map-canvas").boundingBox();
  expect(box, "map canvas must be visible").toBeTruthy();
  await drawRectangle(
    page,
    { x: box!.x + 36, y: box!.y + box!.height - 150 },
    { width: 100, height: 90 },
  );
}

export async function attachGeometryFromList(page: Page, listName: string): Promise<void> {
  const row = page.getByRole("button", { name: listName }).locator("xpath=..");
  await row.getByRole("button", { name: "Attach Geometry" }).click();
  await expect(page.locator("#map-status")).toContainText("verbal-only space");
  await page.locator("#map-canvas").scrollIntoViewIfNeeded();
  await drawOnEmptyMapArea(page);
  await expect(page.locator("main")).toContainText(/Area: [0-9,]+ sq ft · [0-9.]+ acres · [0-9.]+ m²/);
  await page.getByRole("button", { name: "Finish" }).click();
}

export async function cutAcrossZone(page: Page, zoneName: string): Promise<void> {
  await zone(page, zoneName).scrollIntoViewIfNeeded();
  await page.locator("#map-canvas").scrollIntoViewIfNeeded();
  const box = await polygonBox(page, zoneName);
  const canvas = await page.locator("#map-canvas").boundingBox();
  expect(canvas, "map canvas must be visible").toBeTruthy();
  const y = Math.min(
    canvas!.y + canvas!.height - 4,
    Math.max(canvas!.y + 4, box.y + box.height / 2),
  );
  const left = Math.max(canvas!.x + 4, box.x - 8);
  const right = Math.min(canvas!.x + canvas!.width - 4, box.x + box.width + 8);
  await page.mouse.click(left, y);
  await page.mouse.click(right, y);
}

export async function dragFirstVertex(page: Page, dx: number, dy: number): Promise<void> {
  const marker = page.locator("img.leaflet-marker-draggable").first();
  await expect(marker).toBeVisible();
  const box = await marker.boundingBox();
  expect(box, "edit vertex handle must be visible").toBeTruthy();
  const start = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 12 });
  await page.mouse.up();
}

export function parseAreaReadout(text: string): { sqFt: string; acres: string; sqM: string } {
  const match = text.match(/Area:\s*([0-9,]+)\s*sq ft\s*·\s*([0-9.]+)\s*acres\s*·\s*([0-9.]+)\s*m²/);
  expect(match, `area readout missing in: ${text}`).toBeTruthy();
  return { sqFt: match![1], acres: match![2], sqM: match![3] };
}

export async function spaceByName(page: Page, name: string) {
  return page.evaluate(async (spaceName) => {
    const spaces = (await (await fetch("/api/v1/spaces?includeRetired=true")).json()) as Array<{
      id: string;
      name: string;
      status: string;
      areaSqMeters: number | null;
      areaSqFt: number | null;
      areaAcres: number | null;
      geometryGeoJson: unknown;
    }>;
    return spaces.find((space) => space.name === spaceName) ?? null;
  }, name);
}

export async function dashboardMoney(page: Page) {
  return page.evaluate(async () => {
    const dashboard = (await (await fetch("/api/v1/dashboard")).json()) as {
      expectedRentCents: number;
      receivedRentCents: number;
      totalExpensesCents: number;
      noiCents: number;
      netCashFlowCents: number;
    };
    return {
      expectedRentCents: dashboard.expectedRentCents,
      receivedRentCents: dashboard.receivedRentCents,
      totalExpensesCents: dashboard.totalExpensesCents,
      noiCents: dashboard.noiCents,
      netCashFlowCents: dashboard.netCashFlowCents,
    };
  });
}

export async function stubMapTiles(page: Page): Promise<void> {
  await page.route("**/api/v1/map/config", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        streetTileUrl: "https://tiles.example.com/street/{z}/{x}/{y}.png",
        satelliteTileUrl: "https://tiles.example.com/sat/{z}/{x}/{y}.png",
        defaultCenter: [12.340666666666666, 56.78130000000001],
        defaultZoom: 16,
        defaultBasemap: "offline",
      }),
    });
  });
  await page.route("https://tiles.example.com/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "image/png", body: TILE_PNG });
  });
}
