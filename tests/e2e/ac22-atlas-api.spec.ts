import { expect, test } from "@playwright/test";
import { ASSET_A, ensureOwnerAdmin, findByName } from "./helpers";
import { FLOORPLAN_PNG, idempotencyKey } from "./atlas-helpers";

test.describe("AC-22 independent black-box Atlas API coverage", () => {
  test("covers config, atlas listing, locate, history, footprints, and floorplan image headers", async ({
    page,
    playwright,
  }) => {
    await ensureOwnerAdmin(page);

    const config = await page.request.get("/api/v1/atlas/config");
    expect(config.ok()).toBeTruthy();
    const layers = (await config.json()) as {
      street: { tileUrl: string; attribution: string; enabled: boolean };
      satellite: { tileUrl: string; attribution: string; enabled: boolean };
    };
    expect(layers.street.tileUrl).toContain("tile.openstreetmap.org");
    expect(layers.street.attribution).toContain("OpenStreetMap");
    expect(layers.satellite.tileUrl).toContain("arcgisonline.com");
    expect(JSON.stringify(layers)).not.toMatch(/api[_-]?key|secret/i);

    const atlas = await page.request.get("/api/v1/atlas?limit=200");
    expect(atlas.ok()).toBeTruthy();
    const collection = (await atlas.json()) as {
      features: Array<{ properties?: { name?: string; code?: string } }>;
      unlocated: Array<{ name: string }>;
    };
    expect(collection.features.some((feature) => feature.properties?.name === ASSET_A)).toBeTruthy();
    expect(collection.features.some((feature) => feature.properties?.name === "Prairie Sample Yard")).toBeTruthy();
    const fixture = await page.request.post("/api/v1/assets", {
      data: { holdingEntityId: (await findByName<{ id: string; holdingEntityId: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A)).holdingEntityId, name: `QA Unlocated ${Date.now()}`, assetClass: "commercial" },
    });
    expect(fixture.ok()).toBeTruthy();
    const atlasAfter = await page.request.get("/api/v1/atlas?limit=200");
    const unlocated = ((await atlasAfter.json()) as { unlocated: Array<{ name: string }> }).unlocated;
    expect(unlocated.length).toBeGreaterThan(0);

    const hierarchy = await page.request.get("/api/v1/atlas/hierarchy?limit=200");
    expect(hierarchy.ok()).toBeTruthy();

    const space = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "STE-100");
    const locate = await page.request.get(`/api/v1/atlas/locate?type=space&id=${space.id}`);
    expect(locate.ok()).toBeTruthy();

    const history = await page.request.get(`/api/v1/spaces/${space.id}/spatial-history`);
    expect(history.ok()).toBeTruthy();

    const agreement = await findByName<{ id: string }>(page, "/api/v1/agreements?limit=200", "code", "AGR-0001");
    const footprints = await page.request.get(`/api/v1/agreements/${agreement.id}/footprints`);
    expect(footprints.ok()).toBeTruthy();

    const harbor = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    const plans = await page.request.get(`/api/v1/floorplans?assetId=${harbor.id}`);
    expect(plans.ok()).toBeTruthy();
    const planItems = ((await plans.json()) as { items: Array<{ id: string; versions: Array<{ id: string }> }> }).items;
    expect(planItems.length).toBeGreaterThan(0);
    const image = await page.request.get(
      `/api/v1/floorplans/${planItems[0].id}/versions/${planItems[0].versions[0].id}/image`,
    );
    expect(image.ok()).toBeTruthy();
    expect(image.headers()["x-content-type-options"]).toBe("nosniff");
    expect(image.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(image.headers()["cache-control"]).toBe("private, no-store");
    expect(image.headers()["content-type"]).toMatch(/^image\/png/);

    const anonymous = await playwright.request.newContext({
      baseURL: process.env.SYS_E2E_BASE_URL ?? "http://127.0.0.1:3000",
    });
    expect((await anonymous.get("/api/v1/atlas")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/atlas/config")).status()).toBe(401);
    await anonymous.dispose();

    const missingKey = await page.request.post(`/api/v1/assets/${harbor.id}/location`, {
      data: { pin: { type: "Point", coordinates: [12.34, 56.78] } },
    });
    expect(missingKey.status()).toBe(400);

    const harborDetail = await page.request.get(`/api/v1/assets/${harbor.id}`);
    expect(harborDetail.ok()).toBeTruthy();
    const harborBody = (await harborDetail.json()) as { spatialVersion?: number };
    const svg = await page.request.post("/api/v1/floorplans", {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        assetId: harbor.id,
        name: "QA Rejected SVG",
        fileName: "plan.png",
        contentBase64: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64"),
        expectedVersions: { [harbor.id]: harborBody.spatialVersion ?? 1 },
      },
    });
    expect(svg.status()).toBe(400);
    expect(FLOORPLAN_PNG.length).toBeGreaterThan(0);
  });
});
