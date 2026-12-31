import { expect, test } from "@playwright/test";
import {
  ACCOUNTANT,
  ASSET_A,
  OPERATOR,
  SPACE_A,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
} from "./helpers";
import { idempotencyKey, mockAtlasTiles, utcToday } from "./atlas-helpers";
import { loadSeedIds, prepareDesktop } from "./phase45-helpers";

async function assertNoSpatialMutations(page: import("@playwright/test").Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Split boundary" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Merge boundaries" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Map Boundaries" })).toHaveCount(0);
}

test.describe("Phase 4.5 AC-9 view versus edit separation", () => {
  test("hides inline split and merge, gates mutations by role, and keeps Phase 4 actions in menus", async ({
    page,
  }) => {
    test.setTimeout(120000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await mockAtlasTiles(page);
    const ids = await loadSeedIds(page);
    const space = await findByName<{ id: string; spatialVersion?: number }>(
      page,
      "/api/v1/spaces?limit=200",
      "code",
      "STE-100",
    );

    await signIn(page, OPERATOR.email, OPERATOR.password);
    await page.goto("/assets?view=hierarchy");
    await expect(page.getByRole("link", { name: SPACE_A })).toBeVisible();
    await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
    await page.getByRole("row", { name: /STE-100/ }).getByRole("button", { name: "Actions" }).click();
    await expect(page.getByRole("button", { name: "Split space" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Merge with…" })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/assets/atlas");
    await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Edit Map Boundaries" }).click();
    await expect(page.getByRole("button", { name: "Split boundary" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Merge boundaries" })).toBeVisible();

    await page.goto(`/spaces/${space.id}`);
    await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions" }).click();
    await expect(page.getByRole("button", { name: "Split space" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Merge with…" })).toBeVisible();

    await page.goto(`/operations/maintenance/${ids.maintenance.id}`);
    await expect(page.getByRole("button", { name: "Pause schedule" })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions" }).click();
    await expect(page.getByRole("button", { name: "Pause schedule" })).toBeVisible();

    await page.goto(`/operations/coi/${ids.coi.id}`);
    await expect(page.getByRole("button", { name: "Record renewal certificate" })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions" }).click();
    await expect(page.getByRole("button", { name: "Record renewal certificate" })).toBeVisible();

    for (const account of [VIEWER, ACCOUNTANT]) {
      await signIn(page, account.email, account.password);
      await page.goto("/assets?view=hierarchy");
      await assertNoSpatialMutations(page);
      await page.goto("/assets/atlas");
      await assertNoSpatialMutations(page);
      await page.goto(`/spaces/${space.id}`);
      await assertNoSpatialMutations(page);
      await page.goto(`/assets/${ids.assetA.id}`);
      await assertNoSpatialMutations(page);
      await page.keyboard.press("Control+K");
      await expect(page.getByLabel("Search records")).toBeVisible();
      await expect(page.getByRole("button", { name: "Split space" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Merge with…" })).toHaveCount(0);
      await page.keyboard.press("Escape");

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
      expect(split.status(), `${account.role} split`).toBe(403);
    }

    void ASSET_A;
  });
});
