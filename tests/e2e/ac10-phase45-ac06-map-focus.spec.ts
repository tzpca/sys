import { expect, test } from "@playwright/test";
import { AGREEMENT_A, ASSET_A, PARTY_A, SPACE_A, ensureOwnerAdmin, findByName } from "./helpers";
import { leafletZoom, prepareDesktop, viewOnMap } from "./phase45-helpers";

test.describe("Phase 4.5 AC-6 View on map focus, restore, area, and badges", () => {
  test("fits selected geometry from dossiers, restores selection, and shows rolled-up area", async ({ page }) => {
    test.setTimeout(120000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);

    const asset = await findByName<{ id: string; name: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    const prairie = await findByName<{ id: string; name: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      "Prairie Sample Yard",
    );
    const space = await findByName<{ id: string; code: string }>(page, "/api/v1/spaces?limit=200", "code", "STE-100");
    const party = await findByName<{ id: string; displayName: string }>(
      page,
      "/api/v1/parties?limit=200",
      "displayName",
      PARTY_A,
    );
    const agreement = await findByName<{ id: string; code: string }>(
      page,
      "/api/v1/agreements?limit=200",
      "code",
      AGREEMENT_A,
    );

    await page.goto(`/assets/atlas?select=asset:${prairie.id}`);
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.locator(".highlight")).toContainText("Prairie Sample Yard");

    const dossiers = [
      { path: `/assets/${asset.id}`, heading: ASSET_A, select: `asset:${asset.id}`, preview: ASSET_A },
      { path: `/spaces/${space.id}`, heading: SPACE_A, select: `space:${space.id}`, preview: "STE-100" },
      { path: `/parties/${party.id}`, heading: PARTY_A, select: `party:${party.id}`, preview: PARTY_A },
      { path: `/agreements/${agreement.id}`, heading: AGREEMENT_A, select: `agreement:${agreement.id}`, preview: AGREEMENT_A },
    ];

    for (const dossier of dossiers) {
      await page.goto(`/assets/atlas?select=asset:${prairie.id}`);
      await expect(page.locator(".highlight")).toContainText("Prairie Sample Yard");
      await page.goto(dossier.path);
      await expect(page.getByRole("heading", { name: dossier.heading })).toBeVisible();
      await viewOnMap(page).click();
      await expect(page).toHaveURL(new RegExp(`select=${dossier.select}`));
      await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
      if (dossier.select.startsWith("asset:") || dossier.select.startsWith("space:")) {
        await expect(page.locator(".highlight")).toContainText(dossier.preview);
      } else {
        await expect(page.getByText(/STE-100|Harbor Sample Campus|Example Occupant Co|AGR-0001/).first()).toBeVisible();
      }
      const zoom = await leafletZoom(page);
      if (zoom !== null && (dossier.select.startsWith("asset:") || dossier.select.startsWith("space:"))) {
        expect(zoom, `${dossier.heading} street-level or fitted zoom`).toBeGreaterThanOrEqual(14);
      }
      if (zoom !== null && (dossier.select.startsWith("party:") || dossier.select.startsWith("agreement:"))) {
        expect(zoom, `${dossier.heading} fitted zoom`).toBeGreaterThanOrEqual(10);
      }
    }

    await page.goto(`/assets/atlas?select=space:${space.id}`);
    await expect(page.locator(".highlight")).toContainText("STE-100");
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`select=space:${space.id}`));
    await expect(page.locator(".highlight")).toContainText("STE-100");
    await page.getByRole("link", { name: ASSET_A }).first().click();
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`select=space:${space.id}`));
    await expect(page.locator(".highlight")).toContainText("STE-100");

    await page.goto(`/assets/atlas?select=asset:${asset.id}`);
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.getByText("12,000 sq ft").first()).toBeVisible();
    const preview = await page.locator("body").innerText();
    expect(preview).toMatch(/12,000 sq ft/);
    expect(preview).not.toMatch(/○\s*active/i);
    expect(preview).not.toMatch(/\bactive\b.*○|○.*\bactive\b/i);

    const atlas = (await (await page.request.get("/api/v1/atlas?limit=50")).json()) as {
      features: Array<{ properties?: { name?: string; totalAreaSqFt?: number; areaSqFt?: number } }>;
    };
    const harbor = atlas.features.find((feature) => feature.properties?.name === ASSET_A);
    const nested = 12000 + 4000 + 1200 + 900 + 700 + 180;
    expect(harbor?.properties?.totalAreaSqFt ?? harbor?.properties?.areaSqFt).toBe(12000);
    expect(harbor?.properties?.totalAreaSqFt ?? 0).toBeLessThan(nested);
  });
});
