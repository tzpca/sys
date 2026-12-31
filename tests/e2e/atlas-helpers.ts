import { randomBytes } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { ENTITY_A, findByName, uniqueLabel } from "./helpers";

export const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export const FLOORPLAN_PNG = TILE_PNG;

export const FLOORPLAN_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

export const FLOORPLAN_WEBP = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");

export const FLOORPLAN_SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#0f6b5c"/></svg>',
  "utf8",
);

export const FLOORPLAN_HTML = Buffer.from("<!doctype html><html><body>not an image</body></html>", "utf8");

const TILE_HOST = /tile\.openstreetmap\.org|server\.arcgisonline\.com/;

export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

export function idempotencyKey(): string {
  return `qa-${randomBytes(8).toString("hex")}`;
}

export async function mockAtlasTiles(page: Page): Promise<string[]> {
  const requested: string[] = [];
  await page.route(TILE_HOST, async (route) => {
    requested.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: TILE_PNG,
    });
  });
  return requested;
}

export async function blockAtlasTiles(page: Page): Promise<void> {
  await page.route(TILE_HOST, async (route) => {
    await route.abort();
  });
}

export async function openAtlasFromAssets(page: Page): Promise<void> {
  await page.goto("/assets");
  await page.getByRole("link", { name: "Atlas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await expect(page.getByRole("application", { name: "Portfolio atlas map" }).or(page.getByRole("img", { name: "Saved boundaries" }))).toBeVisible();
}

export async function enterEditMode(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Edit Map Boundaries" }).click();
  await expect(page.getByText("Editing map boundaries")).toBeVisible();
}

export async function clickMap(page: Page, fx: number, fy: number): Promise<void> {
  const map = page.locator(".leaflet-container, .atlas-fallback").first();
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  expect(box, "atlas map bounds").toBeTruthy();
  await page.mouse.click(box!.x + box!.width * fx, box!.y + box!.height * fy);
}

export async function drawQuad(page: Page): Promise<void> {
  for (const [fx, fy] of [
    [0.28, 0.28],
    [0.72, 0.28],
    [0.72, 0.72],
    [0.28, 0.72],
  ] as Array<[number, number]>) {
    await clickMap(page, fx, fy);
  }
}

export async function northEntityId(page: Page): Promise<string> {
  const entity = await findByName<{ id: string; legalName: string }>(
    page,
    "/api/v1/entities?limit=200",
    "legalName",
    ENTITY_A,
  );
  return entity.id;
}

export async function createAsset(
  request: APIRequestContext,
  holdingEntityId: string,
  name = uniqueLabel("QA Atlas Asset"),
): Promise<{ id: string; name: string; spatialVersion?: number }> {
  const response = await request.post("/api/v1/assets", {
    data: {
      holdingEntityId,
      name,
      address: "Sample Atlas Campus",
      assetClass: "commercial",
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as { id: string; name: string; spatialVersion?: number };
}

export async function createSpace(
  request: APIRequestContext,
  assetId: string,
  code: string,
  name: string,
  areaSqFt = 400,
): Promise<{ id: string; code: string; name: string; spatialVersion?: number }> {
  const response = await request.post("/api/v1/spaces", {
    data: {
      assetId,
      code,
      name,
      spaceType: "storage",
      areaSqFt,
      isExclusive: true,
      effectiveFrom: "2026-01-01",
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as { id: string; code: string; name: string; spatialVersion?: number };
}

export async function saveAssetLocation(
  request: APIRequestContext,
  assetId: string,
  lng: number,
  lat: number,
): Promise<void> {
  const assetResponse = await request.get(`/api/v1/assets/${assetId}`);
  expect(assetResponse.ok()).toBeTruthy();
  const asset = (await assetResponse.json()) as { spatialVersion?: number };
  const response = await request.post(`/api/v1/assets/${assetId}/location`, {
    headers: { "Idempotency-Key": idempotencyKey() },
    data: {
      pin: { type: "Point", coordinates: [lng, lat] },
      boundary: {
        type: "Polygon",
        coordinates: [[
          [lng - 0.002, lat - 0.002],
          [lng + 0.002, lat - 0.002],
          [lng + 0.002, lat + 0.002],
          [lng - 0.002, lat + 0.002],
          [lng - 0.002, lat - 0.002],
        ]],
      },
      expectedVersions: { [assetId]: asset.spatialVersion ?? 1 },
      effectiveDate: utcToday(),
      reason: "QA atlas fixture location",
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

export async function fillSplitSuccessors(
  page: Page,
  first: { code: string; name: string; area: string },
  second: { code: string; name: string; area: string },
  reason: string,
): Promise<void> {
  const drawer = page.locator(".drawer");
  await drawer.getByLabel("Successor 1 code").fill(first.code);
  await drawer.getByLabel("Successor 2 code").fill(second.code);
  await drawer.getByLabel("Name").nth(0).fill(first.name);
  await drawer.getByLabel("Name").nth(1).fill(second.name);
  await drawer.getByLabel("Area (sq ft)").nth(0).fill(first.area);
  await drawer.getByLabel("Area (sq ft)").nth(1).fill(second.area);
  await drawer.getByLabel("Reason").fill(reason);
}

export function oversizePng(): Buffer {
  return Buffer.concat([FLOORPLAN_PNG, Buffer.alloc(5 * 1024 * 1024)]);
}

export function overDimensionPng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(10001, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, Buffer.from("IHDR"), ihdr, Buffer.alloc(16)]);
}
