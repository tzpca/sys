import { expect, test, type Page } from "@playwright/test";
import { addUtcDays, utcToday } from "../date-helpers";
import {
  ACCOUNTANT,
  AGREEMENT_A,
  ASSET_A,
  ASSET_B,
  ENTITY_A,
  ENTITY_B,
  OWNER,
  PARTY_A,
  SPACE_A,
  VIEWER,
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
  uniqueLabel,
} from "./helpers";

async function openRentRoll(page: Page): Promise<void> {
  await page.goto("/agreements");
  await page.getByRole("button", { name: "Live Rent Roll" }).click();
  await expect(page.getByLabel("Holding Entity")).toBeVisible();
}

test.describe("AC-14 live rent roll, command bar, and responsive layout", () => {
  test("filters the live rent roll, includes vacant spaces, and links to dossiers", async ({ page }) => {
    await ensureOwnerAdmin(page);
    await openRentRoll(page);

    await expect(page.getByLabel("Holding Entity")).toBeVisible();
    await expect(page.getByLabel("Asset")).toBeVisible();
    await expect(page.getByLabel("Space Type")).toBeVisible();
    await expect(page.getByLabel("Occupancy")).toBeVisible();
    await expect(page.getByText(SPACE_A)).toBeVisible();
    const table = page.locator("table");
    await expect(table.getByText(/vacant/i).first()).toBeVisible();
    await expect(table.getByText(/occupied/i).first()).toBeVisible();
    await page.getByLabel("Holding Entity").selectOption({ label: ENTITY_A });
    await expect(table.getByText(ENTITY_B)).toHaveCount(0);
    await expect(table.getByText(ASSET_A).first()).toBeVisible();

    await page.getByLabel("Holding Entity").selectOption({ label: "All" });
    await page.getByLabel("Asset").selectOption({ label: ASSET_B });
    await expect(table.getByText(ASSET_A)).toHaveCount(0);
    await expect(table.getByText(ASSET_B).first()).toBeVisible();

    await page.getByLabel("Asset").selectOption({ label: "All" });
    await page.getByLabel("Space Type").selectOption("parking");
    await expect(table.getByText(/parking/i).first()).toBeVisible();
    await expect(table.getByText(SPACE_A)).toHaveCount(0);

    await page.getByLabel("Space Type").selectOption("All");
    await page.getByLabel("Occupancy").selectOption({ label: "Vacant" });
    await expect(table.getByText(/^Occupied$/)).toHaveCount(0);
    await expect(table.getByText(/Partially occupied/)).toHaveCount(0);
    await expect(table.getByText(/vacant/i).first()).toBeVisible();

    await page.getByLabel("Occupancy").selectOption({ label: "Occupied" });
    await expect(page.getByText(SPACE_A)).toBeVisible();
    await page.getByRole("link", { name: ASSET_A }).first().click();
    await expect(page).toHaveURL(/\/assets\//);
    await page.goto("/agreements");
    await page.getByRole("button", { name: "Live Rent Roll" }).click();
    await page.getByLabel("Occupancy").selectOption({ label: "Occupied" });
    await page.getByRole("link", { name: SPACE_A }).click();
    await expect(page).toHaveURL(/\/spaces\//);
    await page.goto("/agreements");
    await page.getByRole("button", { name: "Live Rent Roll" }).click();
    await page.getByLabel("Occupancy").selectOption({ label: "Occupied" });
    await page.getByRole("link", { name: PARTY_A }).first().click();
    await expect(page).toHaveURL(/\/parties\//);
    await page.goto("/agreements");
    await page.getByRole("button", { name: "Live Rent Roll" }).click();
    await page.getByLabel("Occupancy").selectOption({ label: "Occupied" });
    await page.getByRole("link", { name: /AGR-0001/ }).click();
    await expect(page).toHaveURL(/\/agreements\//);
    await expect(page.getByText(AGREEMENT_A).first()).toBeVisible();
  });

  test("updates rent roll immediately after activate, amend, and terminate", async ({ page }) => {
    await ensureOwnerAdmin(page);
    const today = utcToday();
    const startDate = addUtcDays(today, -30);
    const endDate = addUtcDays(today, 180);
    const amendDate = addUtcDays(today, -20);
    const moveOutDate = addUtcDays(today, -10);
    const entityName = uniqueLabel("QA Roll Entity");
    const assetName = uniqueLabel("QA Roll Asset");
    const partyName = uniqueLabel("QA Roll Party");
    const spaceCode = `RQ-${Date.now().toString(36).slice(-4).toUpperCase()}`;

    const entityResponse = await page.request.post("/api/v1/entities", { data: { legalName: entityName } });
    expect(entityResponse.ok()).toBeTruthy();
    const entity = (await entityResponse.json()) as { id: string };
    const assetResponse = await page.request.post("/api/v1/assets", {
      data: {
        holdingEntityId: entity.id,
        name: assetName,
        address: "Sample Roll Campus",
        assetClass: "commercial",
      },
    });
    expect(assetResponse.ok()).toBeTruthy();
    const asset = (await assetResponse.json()) as { id: string };
    const spaceResponse = await page.request.post("/api/v1/spaces", {
      data: {
        assetId: asset.id,
        code: spaceCode,
        name: "QA Roll Suite",
        spaceType: "commercial",
        effectiveFrom: "2026-01-01",
      },
    });
    expect(spaceResponse.ok()).toBeTruthy();
    const space = (await spaceResponse.json()) as { id: string };
    const partyResponse = await page.request.post("/api/v1/parties", {
      data: {
        kind: "organization",
        displayName: partyName,
        email: `qa.roll.${Date.now()}@example.com`,
        roles: [{ role: "occupant", holdingEntityId: entity.id }],
      },
    });
    expect(partyResponse.ok()).toBeTruthy();
    const party = (await partyResponse.json()) as { id: string };

    await openRentRoll(page);
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    await expect(page.getByText(new RegExp(`${spaceCode} QA Roll Suite`))).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(spaceCode) })).toContainText(/vacant/i);

    const agreementResponse = await page.request.post("/api/v1/agreements", {
      data: {
        holdingEntityId: entity.id,
        spaceIds: [space.id],
        parties: [{ partyId: party.id, role: "occupant" }],
        startDate,
        endDate,
        baseRentCents: 140000,
        depositCents: 140000,
        activate: true,
      },
    });
    expect(agreementResponse.ok(), await agreementResponse.text()).toBeTruthy();
    const agreement = (await agreementResponse.json()) as { id: string };

    await openRentRoll(page);
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    await expect(page.getByRole("row", { name: new RegExp(spaceCode) })).toContainText(/occupied/i);
    await expect(page.getByRole("row", { name: new RegExp(spaceCode) })).toContainText("CAD 1,400.00");

    const amended = await page.request.post(`/api/v1/agreements/${agreement.id}/amend`, {
      data: {
        effectiveDate: amendDate,
        changeType: "escalation",
        baseRentCents: 150000,
        reason: "QA rent roll amend",
      },
    });
    expect(amended.ok(), await amended.text()).toBeTruthy();
    await openRentRoll(page);
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    await expect(page.getByRole("row", { name: new RegExp(spaceCode) })).toContainText("CAD 1,500.00");

    const terminated = await page.request.post(`/api/v1/agreements/${agreement.id}/terminate`, {
      data: { moveOutDate, reason: "QA rent roll terminate" },
    });
    expect(terminated.ok(), await terminated.text()).toBeTruthy();
    await openRentRoll(page);
    await page.getByLabel("Holding Entity").selectOption({ label: entityName });
    await expect(page.getByRole("row", { name: new RegExp(spaceCode) })).toContainText(/vacant/i);
  });

  test("opens the command bar with keyboard and Search, finds records, and gates action verbs", async ({
    page,
  }) => {
    await ensureRoleUsers(page);
    await signIn(page, OWNER.email, OWNER.password);
    await page.goto("/assets", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Assets" })).toBeVisible();
    await page.getByRole("heading", { name: "Assets" }).click();

    await page.keyboard.press("Control+K");
    await expect(page.getByLabel("Search records")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Search records")).toHaveCount(0);

    await page.getByRole("button", { name: "Search" }).click();
    const command = page.getByRole("dialog", { name: "Search" });
    await expect(command.getByLabel("Search records")).toBeVisible();
    await expect(command.getByRole("button", { name: "New Agreement" })).toBeVisible();
    await expect(command.getByRole("button", { name: "New Asset" })).toBeVisible();
    await expect(command.getByRole("button", { name: "New Space" })).toBeVisible();
    await expect(command.getByRole("button", { name: "New Party" })).toBeVisible();
    await expect(command.getByRole("button", { name: "New Holding Entity" })).toBeVisible();
    await command.getByLabel("Search records").fill("STE-100");
    await command.getByRole("button", { name: /STE-100 Sample Suite/ }).click();
    await expect(page).toHaveURL(/\/spaces\//);
    await expect(page.getByText(SPACE_A).first()).toBeVisible();

    await signIn(page, VIEWER.email, VIEWER.password);
    await page.keyboard.press("Control+K");
    const viewerCommand = page.getByRole("dialog", { name: "Search" });
    await expect(viewerCommand.getByLabel("Search records")).toBeVisible();
    await expect(viewerCommand.getByRole("button", { name: "New Agreement" })).toHaveCount(0);
    await expect(viewerCommand.getByRole("button", { name: "New Asset" })).toHaveCount(0);
    await expect(viewerCommand.getByRole("button", { name: "New Space" })).toHaveCount(0);
    await expect(viewerCommand.getByRole("button", { name: "New Party" })).toHaveCount(0);
    await expect(viewerCommand.getByRole("button", { name: "New Holding Entity" })).toHaveCount(0);
    await viewerCommand.getByLabel("Search records").fill("Harbor");
    await expect(viewerCommand.getByText(/Harbor Sample Campus/)).toBeVisible();
    await page.keyboard.press("Escape");

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    await page.getByRole("button", { name: "Search" }).click();
    const accountantCommand = page.getByRole("dialog", { name: "Search" });
    await expect(accountantCommand.getByRole("button", { name: "New Agreement" })).toHaveCount(0);
    await expect(accountantCommand.getByRole("button", { name: "New Asset" })).toHaveCount(0);
    await expect(accountantCommand.getByRole("button", { name: "New Party" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

  test("keeps desktop and mobile layouts free of runtime errors and horizontal overflow", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    await signIn(page, OWNER.email, OWNER.password);

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      const guards = attachRuntimeGuards(page);
      for (const path of ["/", "/assets", "/parties", "/agreements", "/ledger", "/operations", "/vault", "/admin"]) {
        await page.goto(path, { waitUntil: "networkidle" });
        await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
        await assertNoHorizontalOverflow(page);
      }

      if (viewport.width === 1280) {
        await expect(page.locator(".rail")).toBeVisible();
        await expect(page.getByRole("link", { name: "Overview", exact: true })).toBeVisible();
      } else {
        await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
        await page.getByRole("button", { name: "Menu" }).click();
        await expect(page.getByRole("link", { name: "Assets", exact: true })).toBeVisible();
        await assertNoHorizontalOverflow(page);
      }

      expect(guards.consoleErrors, `${viewport.width} console`).toEqual([]);
      expect(guards.pageErrors, `${viewport.width} page`).toEqual([]);
      expect(guards.failedRequests, `${viewport.width} network`).toEqual([]);
    }
  });
});
