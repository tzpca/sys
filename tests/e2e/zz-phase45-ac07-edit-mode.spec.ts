import { expect, test } from "@playwright/test";
import { utcToday } from "../date-helpers";
import { OPERATOR, ensureOwnerAdmin, ensureRoleUsers, signIn, uniqueLabel } from "./helpers";
import {
  createAsset,
  createSpace,
  drawQuad,
  enterEditMode,
  mockAtlasTiles,
  northEntityId,
  saveAssetLocation,
} from "./atlas-helpers";
import { atlasLayoutMetrics, prepareDesktop, visibleMapRatio } from "./phase45-helpers";

test.describe("Phase 4.5 AC-7 compact Edit Mode", () => {
  test("keeps map size, shows toolbar without scrolling, and preserves draw, undo, reshape guards, save, and discard", async ({
    page,
  }) => {
    test.setTimeout(120000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);
    await mockAtlasTiles(page);
    page.on("dialog", (dialog) => dialog.accept());

    const entityId = await northEntityId(page);
    const asset = await createAsset(page.request, entityId, uniqueLabel("QA Edit Campus"));
    await saveAssetLocation(page.request, asset.id, -79.701, 43.488);
    const space = await createSpace(page.request, asset.id, `QE${Date.now().toString(36).slice(-4).toUpperCase()}`, "QA Edit Space", 400);

    await page.goto(`/assets/atlas?select=asset:${asset.id}`);
    await expect(page.locator(".atlas-map")).toBeVisible();
    const browse = await atlasLayoutMetrics(page);

    await enterEditMode(page);
    const edit = await atlasLayoutMetrics(page);
    expect(edit.mapHeight).toBeGreaterThanOrEqual(560);
    expect(edit.mapWidth).toBeGreaterThanOrEqual(browse.mapWidth - 1);

    await expect(page.getByText("Editing map boundaries")).toBeVisible();
    await expect(page.getByRole("button", { name: "Place pin" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Draw boundary" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Redo" })).toBeVisible();
    await expect(page.getByLabel("Latitude")).toBeVisible();
    await expect(page.getByLabel("Longitude")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Discard" })).toBeVisible();

    const lat = await page.getByLabel("Latitude").boundingBox();
    const lng = await page.getByLabel("Longitude").boundingBox();
    expect(lat && lng, "Latitude and Longitude fields").toBeTruthy();
    const layoutDefects: string[] = [];
    if (Math.abs((lat?.y ?? 0) - (lng?.y ?? 0)) >= 12) {
      layoutDefects.push("Latitude and Longitude are not side by side");
    }
    for (const name of ["Editing map boundaries", "Latitude", "Longitude", "Save", "Discard"]) {
      const locator = name === "Latitude" || name === "Longitude" ? page.getByLabel(name) : page.getByText(name, { exact: name !== "Editing map boundaries" });
      const box = await locator.first().boundingBox();
      if (!box || box.y < 0 || box.y + box.height > 900) {
        layoutDefects.push(`${name} is not visible without scrolling`);
      }
    }
    const mapRatio = await visibleMapRatio(page);
    if (mapRatio < 0.8) {
      layoutDefects.push(`only ${Math.round(mapRatio * 100)}% of map height is visible without scrolling`);
    }
    expect(layoutDefects, layoutDefects.join("; ")).toEqual([]);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.getByRole("button", { name: "Draw boundary" }).click();
    await drawQuad(page);
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Redo" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After:/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard" }).click();
    const discard = page.locator(".drawer");
    if (await discard.isVisible()) {
      await discard.getByRole("button", { name: /Review|Discard/ }).first().click();
      if (await discard.getByRole("button", { name: "Discard" }).isVisible()) {
        await discard.getByRole("button", { name: "Discard" }).click();
      }
    }
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);

    await enterEditMode(page);
    await page.getByRole("button", { name: "Draw boundary" }).click();
    await drawQuad(page);
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("button", { name: "Confirm save" }).click();
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);

    const currentSpace = (await (await page.request.get(`/api/v1/spaces/${space.id}`)).json()) as {
      spatialVersion?: number;
    };
    const hole = await page.request.post(`/api/v1/spaces/${space.id}/geometry`, {
      headers: { "Idempotency-Key": `qa-${Date.now()}` },
      data: {
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [-79.702, 43.487],
              [-79.699, 43.487],
              [-79.699, 43.49],
              [-79.702, 43.49],
              [-79.702, 43.487],
            ],
            [
              [-79.7012, 43.4878],
              [-79.7008, 43.4878],
              [-79.7008, 43.4882],
              [-79.7012, 43.4882],
              [-79.7012, 43.4878],
            ],
          ],
        },
        expectedVersions: { [space.id]: currentSpace.spatialVersion ?? 1 },
        effectiveDate: utcToday(),
        reason: "QA holed polygon fixture",
      },
    });
    expect(hole.ok(), await hole.text()).toBeTruthy();
    await page.goto(`/assets/atlas?select=space:${space.id}`);
    await enterEditMode(page);
    const reshape = page.getByRole("button", { name: "Reshape" });
    if (await reshape.isEnabled()) {
      await reshape.click();
    }
    await expect(reshape).toBeDisabled();
    await expect(page.getByText(/hole|MultiPolygon|cannot reshape|not supported|remaining parts/i).first()).toBeVisible();
  });
});
