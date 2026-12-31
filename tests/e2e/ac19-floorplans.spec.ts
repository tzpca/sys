import { expect, test } from "@playwright/test";
import {
  ASSET_A,
  ASSET_B,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
  uniqueLabel,
} from "./helpers";
import {
  FLOORPLAN_HTML,
  FLOORPLAN_JPEG,
  FLOORPLAN_PNG,
  FLOORPLAN_SVG,
  FLOORPLAN_WEBP,
  createAsset,
  createSpace,
  enterEditMode,
  idempotencyKey,
  mockAtlasTiles,
  northEntityId,
  overDimensionPng,
  oversizePng,
  saveAssetLocation,
} from "./atlas-helpers";

async function attachFile(page: import("@playwright/test").Page, name: string, mimeType: string, buffer: Buffer) {
  await page.getByLabel("Floorplan image").setInputFiles({ name, mimeType, buffer });
  const uploaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/v1/floorplans") && response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Attach floorplan" }).click();
  return uploaded;
}

test.describe("AC-19 floorplans, headers, validation, and versions", () => {
  test("attaches, positions, assigns, toggles, and validates floorplan images", async ({ page, playwright }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await mockAtlasTiles(page);

    const harbor = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    await page.goto(`/assets/atlas?select=asset:${harbor.id}`);
    await expect(page.getByRole("button", { name: "Floorplan" })).toBeVisible();
    await page.getByRole("button", { name: "Floorplan" }).click();
    await expect(page.locator("img.floorplan-image")).toBeVisible();
    await page.getByRole("button", { name: "Hide floorplan" }).click();
    await expect(page.locator("img.floorplan-image")).toHaveCount(0);

    const entityId = await northEntityId(page);
    const asset = await createAsset(page.request, entityId, uniqueLabel("QA Floorplan Hall"));
    await saveAssetLocation(page.request, asset.id, 12.37, 56.785);
    const indoor = await createSpace(page.request, asset.id, `IN${Date.now().toString(36).slice(-4)}`, "QA Indoor Room", 220);

    await page.goto(`/assets/atlas?select=asset:${asset.id}`);
    await enterEditMode(page);
    await attachFile(page, "qa-floor.png", "image/png", FLOORPLAN_PNG);
    await expect(page.getByRole("button", { name: /Floorplan|Hide floorplan/ })).toBeVisible();

    await expect(page.getByRole("heading", { name: "Position floorplan" })).toBeVisible();
    await page.getByRole("textbox", { name: "South" }).fill("56.783");
    await page.getByRole("textbox", { name: "West" }).fill("12.368");
    await page.getByRole("textbox", { name: "North" }).fill("56.787");
    await page.getByRole("textbox", { name: "East" }).fill("12.372");
    await page.getByLabel("Rotation (0–359°)").fill("15");
    await page.getByLabel("Opacity (0–1)").fill("0.8");
    const savePlacement = page.getByRole("button", { name: "Save floorplan placement" });
    await savePlacement.scrollIntoViewIfNeeded();
    const placementSaved = page.waitForResponse((response) =>
      response.url().includes("/overlay") && response.request().method() === "POST",
    );
    await savePlacement.click();
    expect((await placementSaved).ok()).toBeTruthy();
    await expect(page.getByLabel("Rotation (0–359°)")).toHaveValue("15");
    await expect(page.getByLabel("Opacity (0–1)")).toHaveValue("0.8");
    await page.getByLabel("Indoor Space").selectOption({ label: `${indoor.code} QA Indoor Room` });
    const assignIndoor = page.getByRole("button", { name: "Assign indoor Space" });
    await assignIndoor.scrollIntoViewIfNeeded();
    const assigned = page.waitForResponse((response) =>
      response.url().includes("/geometry") && response.request().method() === "POST",
    );
    await assignIndoor.click();
    expect((await assigned).ok()).toBeTruthy();
    await expect(page.getByRole("alert")).toHaveCount(0);

    await attachFile(page, "drawing.svg.png", "image/png", FLOORPLAN_SVG);
    await expect(page.getByRole("alert").first()).toBeVisible();
    await attachFile(page, "page.html", "text/html", FLOORPLAN_HTML);
    await expect(page.getByRole("alert").first()).toBeVisible();
    await attachFile(page, "huge.png", "image/png", oversizePng());
    await expect(page.getByRole("alert").first()).toBeVisible();
    await attachFile(page, "wide.png", "image/png", overDimensionPng());
    await expect(page.getByRole("alert").first()).toBeVisible();

    expect((await attachFile(page, "qa-floor.jpg", "image/jpeg", FLOORPLAN_JPEG)).ok()).toBeTruthy();
    expect((await attachFile(page, "qa-floor.webp", "image/webp", FLOORPLAN_WEBP)).ok()).toBeTruthy();

    const listed = await page.request.get(`/api/v1/floorplans?assetId=${asset.id}`);
    expect(listed.ok(), await listed.text()).toBeTruthy();
    const plans = (await listed.json()) as {
      items: Array<{
        id: string;
        name: string;
        currentVersionNumber: number;
        versions: Array<{ id: string; versionNumber: number; contentType: string }>;
      }>;
    };
    expect(plans.items.some((item) => item.versions.some((version) => version.contentType === "image/jpeg"))).toBeTruthy();
    expect(plans.items.some((item) => item.versions.some((version) => version.contentType === "image/webp"))).toBeTruthy();
    const plan = plans.items.find((item) => item.name === "qa-floor.png") ?? plans.items[0];
    const replaced = await page.request.post(`/api/v1/floorplans/${plan.id}/versions`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        fileName: "qa-floor-replaced.jpg",
        contentBase64: FLOORPLAN_JPEG.toString("base64"),
        expectedVersions: { [plan.id]: plan.currentVersionNumber },
      },
    });
    expect(replaced.ok(), await replaced.text()).toBeTruthy();
    const refreshed = await page.request.get(`/api/v1/floorplans/${plan.id}`);
    expect(refreshed.ok(), await refreshed.text()).toBeTruthy();
    const planAfter = (await refreshed.json()) as {
      id: string;
      versions: Array<{ id: string; versionNumber: number; contentType: string }>;
    };
    expect(planAfter.versions.length).toBeGreaterThan(1);
    const first = planAfter.versions.find((version) => version.versionNumber === 1)!;
    const current = planAfter.versions[planAfter.versions.length - 1];

    const image = await page.request.get(`/api/v1/floorplans/${plan.id}/versions/${current.id}/image`);
    expect(image.ok()).toBeTruthy();
    expect(image.headers()["content-type"]).toMatch(/^image\/(png|jpeg|webp)/);
    expect(image.headers()["x-content-type-options"]).toBe("nosniff");
    expect(image.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(image.headers()["cache-control"]).toBe("private, no-store");

    const preserved = await page.request.get(`/api/v1/floorplans/${plan.id}/versions/${first.id}/image`);
    expect(preserved.ok()).toBeTruthy();
    expect(preserved.headers()["content-type"]).toMatch(/^image\/png/);

    const anonymous = await playwright.request.newContext({
      baseURL: process.env.SYS_E2E_BASE_URL ?? "http://127.0.0.1:3000",
    });
    const unauth = await anonymous.get(`/api/v1/floorplans/${plan.id}/versions/${current.id}/image`);
    expect(unauth.status()).toBe(401);
    await anonymous.dispose();

    const south = await findByName<{ id: string; spatialVersion?: number }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_B,
    );
    const southPlan = await page.request.post("/api/v1/floorplans", {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        assetId: south.id,
        name: "QA South Plan",
        fileName: "south.png",
        contentBase64: FLOORPLAN_PNG.toString("base64"),
        expectedVersions: { [south.id]: south.spatialVersion ?? 1 },
      },
    });
    expect(southPlan.ok(), await southPlan.text()).toBeTruthy();
    const southBody = (await southPlan.json()) as { id: string; versions: Array<{ id: string }> };

    await signIn(page, VIEWER.email, VIEWER.password);
    await mockAtlasTiles(page);
    await page.goto(`/assets/atlas?select=asset:${harbor.id}`);
    await expect(page.getByRole("button", { name: "Floorplan" })).toBeVisible();
    await page.getByRole("button", { name: "Floorplan" }).click();
    await expect(page.locator("img.floorplan-image")).toBeVisible();
    await expect(page.getByRole("button", { name: "Attach floorplan" })).toHaveCount(0);
    await page.getByRole("button", { name: "Hide floorplan" }).click();
    await expect(page.locator("img.floorplan-image")).toHaveCount(0);

    const hidden = await page.request.get(
      `/api/v1/floorplans/${southBody.id}/versions/${southBody.versions[0].id}/image`,
    );
    expect([403, 404]).toContain(hidden.status());
  });
});
