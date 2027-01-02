import { expect, test } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  ASSET_B,
  PARTY_A,
  SPACE_A,
  ensureOwnerAdmin,
  findByName,
} from "./helpers";
import { utcToday } from "../date-helpers";
import { mockAtlasTiles } from "./atlas-helpers";

test.describe("AC-17 bi-directional Atlas navigation and URL state", () => {
  test("walks Map, Dossiers, hierarchy, Back, and shared URL restore", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await mockAtlasTiles(page);

    const space = await findByName<{ id: string; code: string; name: string }>(
      page,
      "/api/v1/spaces?limit=200",
      "code",
      "STE-100",
    );
    const agreement = await findByName<{ id: string; code: string }>(
      page,
      "/api/v1/agreements?limit=200",
      "code",
      AGREEMENT_A,
    );
    const party = await findByName<{ id: string; displayName: string }>(
      page,
      "/api/v1/parties?limit=200",
      "displayName",
      PARTY_A,
    );
    const prairie = await findByName<{ id: string; name: string; holdingEntityId: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_B,
    );

    await page.goto(`/assets/atlas?select=space:${space.id}`);
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.locator(".highlight")).toContainText("STE-100");
    await expect(page.getByRole("link", { name: "Open dossier" }).first()).toBeVisible();
    await page.getByRole("link", { name: "Open dossier" }).first().click();
    await expect(page.getByRole("heading", { name: SPACE_A })).toBeVisible();
    await page.getByRole("button", { name: "Current & Past Agreements" }).click();
    await page.getByRole("link", { name: AGREEMENT_A }).click();
    await expect(page.getByRole("heading", { name: AGREEMENT_A })).toBeVisible();
    await page.getByRole("button", { name: "Parties" }).click();
    await page.getByRole("link", { name: PARTY_A }).click();
    await expect(page.getByRole("heading", { name: PARTY_A })).toBeVisible();
    await page.getByRole("button", { name: "Roles & Agreements" }).click();
    await page.getByRole("link", { name: AGREEMENT_A }).click();
    await page.getByRole("button", { name: "Covered Spaces" }).click();
    await page.getByRole("link", { name: SPACE_A }).click();
    await page.getByRole("link", { name: "View on map" }).click();
    await expect(page).toHaveURL(new RegExp(`/assets/atlas\\?select=space:${space.id}`));
    await expect(page.locator(".highlight")).toContainText("STE-100");

    await page.goto("/assets?view=hierarchy");
    await page.getByRole("row", { name: /STE-100/ }).getByRole("link", { name: "View on map" }).click();
    await expect(page).toHaveURL(new RegExp(`select=space:${space.id}`));
    await expect(page.locator(".highlight")).toContainText("STE-100");

    await page.goto(`/assets/atlas?select=space:${space.id}`);
    await expect(page.getByRole("link", { name: "Open dossier" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Show in hierarchy" }).first().click();
    await expect(page).toHaveURL(/view=hierarchy/);
    await expect(page.locator(".highlight")).toContainText("STE-100");

    const unlocatedName = `QA Unlocated ${Date.now()}`;
    const created = await page.request.post("/api/v1/assets", {
      data: { holdingEntityId: prairie.holdingEntityId, name: unlocatedName, assetClass: "industrial" },
    });
    expect(created.ok()).toBeTruthy();
    const unlocated = (await created.json()) as { id: string };
    await page.goto(`/assets/${unlocated.id}`);
    await page.getByRole("link", { name: "View on map" }).click();
    await expect(page.getByText(`${unlocatedName} has no map location yet.`)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Without a map location" })).toBeVisible();
    await expect(page.getByRole("list").getByRole("link", { name: unlocatedName }).first()).toBeVisible();

    const asOf = utcToday();
    const shared = `/assets/atlas?select=space:${space.id}&occupancy=occupied&asOf=${asOf}&layer=street`;
    await page.goto(shared);
    await expect(page.getByLabel("Occupancy")).toHaveValue("occupied");
    await expect(page.getByLabel("As of")).toHaveValue(asOf);
    await expect(page.locator(".highlight")).toContainText("STE-100");
    await expect(page.getByRole("link", { name: "Open dossier" }).first()).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/occupancy=occupied/);
    await expect(page).toHaveURL(new RegExp(`asOf=${asOf}`));
    await expect(page).toHaveURL(new RegExp(`select=space:${space.id}`));
    await expect(page.getByLabel("Occupancy")).toHaveValue("occupied");
    await expect(page.locator(".highlight")).toContainText("STE-100");
    await expect(page.getByRole("link", { name: "Open dossier" }).first()).toBeVisible();

    await page.getByRole("link", { name: ASSET_A }).click();
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/occupancy=occupied/);
    await expect(page.locator(".highlight")).toContainText("STE-100");

    await page.goto(`/parties/${party.id}`);
    await page.getByRole("link", { name: "View on map" }).click();
    await expect(page).toHaveURL(/\/assets\/atlas/);
    await page.goto(`/agreements/${agreement.id}`);
    await page.getByRole("link", { name: "View on map" }).click();
    await expect(page).toHaveURL(/\/assets\/atlas/);
  });
});
