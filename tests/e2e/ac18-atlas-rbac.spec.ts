import { expect, test } from "@playwright/test";
import {
  ACCOUNTANT,
  ASSET_A,
  SPACE_A,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
} from "./helpers";
import { idempotencyKey, mockAtlasTiles, utcToday } from "./atlas-helpers";

async function assertReadOnlyAtlas(page: import("@playwright/test").Page): Promise<void> {
  await mockAtlasTiles(page);
  await page.goto("/assets/atlas");
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Actions" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Map Boundaries" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Draw boundary" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: ASSET_A })).toBeVisible();

  await page.goto("/assets?view=hierarchy");
  await expect(page.getByRole("link", { name: SPACE_A })).toBeVisible();
  await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
  await page.getByRole("row", { name: /STE-100/ }).getByRole("link", { name: "View on map" }).click();
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();

  const space = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "STE-100");
  await page.goto(`/spaces/${space.id}`);
  await expect(page.getByRole("heading", { name: SPACE_A })).toBeVisible();
  await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View on map" })).toBeVisible();

  await page.keyboard.press("Control+K");
  await expect(page.getByLabel("Search records")).toBeVisible();
  await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge spaces" })).toHaveCount(0);
  await page.keyboard.press("Escape");
}

test.describe("AC-18 Accountant and Viewer Atlas RBAC", () => {
  test("hides edit, split, and merge actions and rejects direct writes", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    const asset = await findByName<{ id: string; spatialVersion?: number }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_A,
    );
    const space = await findByName<{ id: string; spatialVersion?: number }>(
      page,
      "/api/v1/spaces?limit=200",
      "code",
      "STE-100",
    );

    for (const account of [ACCOUNTANT, VIEWER]) {
      await signIn(page, account.email, account.password);
      await assertReadOnlyAtlas(page);

      const location = await page.request.post(`/api/v1/assets/${asset.id}/location`, {
        headers: { "Idempotency-Key": idempotencyKey() },
        data: {
          pin: { type: "Point", coordinates: [12.34, 56.78] },
          expectedVersions: { [asset.id]: asset.spatialVersion ?? 1 },
          effectiveDate: utcToday(),
        },
      });
      expect(location.status(), `${account.role} location write`).toBe(403);

      const geometry = await page.request.post(`/api/v1/spaces/${space.id}/geometry`, {
        headers: { "Idempotency-Key": idempotencyKey() },
        data: {
          geometry: {
            type: "Polygon",
            coordinates: [[[12.3394, 56.7794], [12.3404, 56.7794], [12.3404, 56.7802], [12.3394, 56.7802], [12.3394, 56.7794]]],
          },
          expectedVersions: { [space.id]: space.spatialVersion ?? 1 },
          effectiveDate: utcToday(),
        },
      });
      expect(geometry.status(), `${account.role} geometry write`).toBe(403);

      const split = await page.request.post(`/api/v1/spaces/${space.id}/split`, {
        headers: { "Idempotency-Key": idempotencyKey() },
        data: {
          successors: [
            { code: "NOPE-A", name: "Nope A", areaSqFt: 600 },
            { code: "NOPE-B", name: "Nope B", areaSqFt: 600 },
          ],
          expectedVersions: { [space.id]: space.spatialVersion ?? 1 },
          effectiveDate: utcToday(),
        },
      });
      expect(split.status(), `${account.role} split write`).toBe(403);

      const merge = await page.request.post("/api/v1/spaces/merge", {
        headers: { "Idempotency-Key": idempotencyKey() },
        data: {
          sourceSpaceIds: [space.id, space.id],
          successor: { code: "NOPE-M", name: "Nope M", areaSqFt: 1200 },
          expectedVersions: { [space.id]: space.spatialVersion ?? 1 },
          effectiveDate: utcToday(),
        },
      });
      expect(merge.status(), `${account.role} merge write`).toBe(403);
    }
  });
});
