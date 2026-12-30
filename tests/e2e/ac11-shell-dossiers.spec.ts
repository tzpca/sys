import { expect, test } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  ENTITY_A,
  PARTY_A,
  SPACE_A,
  assertDossierReadOnly,
  ensureOwnerAdmin,
  findByName,
} from "./helpers";

const NAV_ITEMS = [
  "Overview",
  "Assets",
  "Parties",
  "Agreements",
  "Ledger",
  "Operations",
  "Inbox & Vault",
  "Admin & Access",
] as const;

test.describe("AC-11 navigation rail, themes, and view/edit separation", () => {
  test.beforeEach(async ({ page }) => {
    await ensureOwnerAdmin(page);
  });

  test("renders all eight navigation items and honest Phase 2/4 placeholders", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(String(error)));

    await page.goto("/");
    for (const item of NAV_ITEMS) {
      await expect(page.getByRole("link", { name: item, exact: true })).toBeVisible();
    }

    await page.getByRole("link", { name: "Ledger", exact: true }).click();
    await expect(
      page.getByText("Journal Ledger, payments, expenses, and financial reporting arrive in v2 Phase 2."),
    ).toBeVisible();
    await expect(page.locator("form, input, textarea, select")).toHaveCount(0);

    await page.getByRole("link", { name: "Operations", exact: true }).click();
    await expect(
      page.getByText("Work orders, inspections, and compliance tracking arrive in v2 Phase 4."),
    ).toBeVisible();
    await expect(page.locator("form, input, textarea, select")).toHaveCount(0);

    await page.getByRole("link", { name: "Inbox & Vault", exact: true }).click();
    await expect(
      page.getByText("Triage Inbox, Document Vault, and OCR review queue arrive in v2 Phase 4."),
    ).toBeVisible();
    await expect(page.locator("form, input, textarea, select")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
  });

  test("toggles Light and Dark themes, updates CSS tokens, and persists across reload", async ({
    page,
  }) => {
    await page.goto("/");
    const lightBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
    );
    expect(lightBg.length).toBeGreaterThan(0);

    await page.getByRole("button", { name: /dark theme/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const darkBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
    );
    expect(darkBg).not.toEqual(lightBg);
    expect(await page.evaluate(() => localStorage.getItem("sys-theme"))).toBe("dark");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const reloadedBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
    );
    expect(reloadedBg).toEqual(darkBg);

    await page.getByRole("button", { name: /light theme/i }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const restoredBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
    );
    expect(restoredBg).toEqual(lightBg);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("keeps Entity, Asset, Space, Party, and Agreement dossiers free of inline editors", async ({
    page,
  }) => {
    const entity = await findByName<{ id: string; legalName: string }>(
      page,
      "/api/v1/entities?limit=200",
      "legalName",
      ENTITY_A,
    );
    const asset = await findByName<{ id: string; name: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_A,
    );
    const space = await findByName<{ id: string; code: string }>(
      page,
      "/api/v1/spaces?limit=200",
      "code",
      "STE-100",
    );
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

    const dossiers = [
      { path: `/entities/${entity.id}`, heading: ENTITY_A },
      { path: `/assets/${asset.id}`, heading: ASSET_A },
      { path: `/spaces/${space.id}`, heading: SPACE_A },
      { path: `/parties/${party.id}`, heading: PARTY_A },
      { path: `/agreements/${agreement.id}`, heading: AGREEMENT_A },
    ];

    for (const dossier of dossiers) {
      await page.goto(dossier.path);
      await expect(page.getByText(dossier.heading).first()).toBeVisible();
      await assertDossierReadOnly(page);
    }
  });
});
