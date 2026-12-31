import { expect, test, type Page } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  ENTITY_A,
  OWNER,
  PARTY_A,
  SPACE_A,
  ensureOwnerAdmin,
  findByName,
  openActivity,
  uniqueLabel,
} from "./helpers";

async function openLoadedActivity(page: Page): Promise<string> {
  await openActivity(page);
  await expect(page.getByText("No activity recorded yet.")).toHaveCount(0);
  await expect(page.locator("ol li time").first()).toBeVisible();
  const activity = await page.locator("body").innerText();
  expect(activity).not.toContain("No activity recorded yet.");
  return activity;
}

async function expectDossierChrome(page: import("@playwright/test").Page, tabs: string[]): Promise<void> {
  await expect(page.locator("body")).toContainText("→");
  const badge = page.locator(".badge").first();
  await expect(badge).toBeVisible();
  const badgeText = (await badge.innerText()).trim();
  expect(badgeText.length).toBeGreaterThan(1);
  await expect(page.locator(".kpi, .kpis").first()).toBeVisible();
  for (const tab of tabs) {
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }
}

test.describe("AC-12 bi-directional dossier navigation and activity", () => {
  test.beforeEach(async ({ page }) => {
    await ensureOwnerAdmin(page);
  });

  test("navigates Asset to Space to Agreement to Party and back, including a terminated agreement", async ({
    page,
  }) => {
    const asset = await findByName<{ id: string; name: string; holdingEntityId: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      ASSET_A,
    );
    const spaceResponse = await page.request.post("/api/v1/spaces", {
      data: {
        assetId: asset.id,
        code: `QA-${Date.now().toString(36).slice(-4).toUpperCase()}`,
        name: "QA Navigation Suite",
        spaceType: "residential",
        effectiveFrom: "2026-01-01",
        isExclusive: true,
      },
    });
    expect(spaceResponse.ok(), await spaceResponse.text()).toBeTruthy();
    const vacant = (await spaceResponse.json()) as { id: string; code: string; name: string };
    const party = await findByName<{ id: string; displayName: string }>(
      page,
      "/api/v1/parties?limit=200",
      "displayName",
      PARTY_A,
    );

    const created = await page.request.post("/api/v1/agreements", {
      data: {
        holdingEntityId: asset.holdingEntityId,
        spaceIds: [vacant.id],
        parties: [{ partyId: party.id, role: "occupant" }],
        startDate: "2026-03-01",
        endDate: "2026-09-30",
        baseRentCents: 125000,
        depositCents: 125000,
        activate: true,
      },
    });
    expect(created.ok(), await created.text()).toBeTruthy();
    const agreement = (await created.json()) as { id: string; code: string };
    const terminated = await page.request.post(`/api/v1/agreements/${agreement.id}/terminate`, {
      data: { moveOutDate: "2026-06-15", reason: "QA historical navigation" },
    });
    expect(terminated.ok(), await terminated.text()).toBeTruthy();

    await page.goto("/assets");
    await page.getByRole("link", { name: ASSET_A }).first().click();
    await expect(page.getByText(ASSET_A).first()).toBeVisible();
    await expectDossierChrome(page, ["Overview", "Spaces", "Agreements", "Activity"]);
    await page.getByRole("button", { name: "Spaces", exact: true }).click();
    await page.getByRole("link", { name: SPACE_A }).click();
    await expect(page.getByText(SPACE_A).first()).toBeVisible();
    await expectDossierChrome(page, ["Overview", "Sub-Spaces", "Current & Past Agreements", "Activity"]);
    await page.getByRole("button", { name: "Current & Past Agreements" }).click();
    await page.getByRole("link", { name: new RegExp(AGREEMENT_A) }).click();
    await expect(page.getByText(AGREEMENT_A).first()).toBeVisible();
    await expectDossierChrome(page, ["Terms & Clauses", "Covered Spaces", "Parties", "Amendments", "Activity"]);
    await page.getByRole("button", { name: "Parties", exact: true }).click();
    await page.getByRole("link", { name: PARTY_A }).click();
    await expect(page.getByText(PARTY_A).first()).toBeVisible();
    await expectDossierChrome(page, ["Profile", "Roles & Agreements", "Activity"]);

    await page.getByRole("button", { name: "Roles & Agreements" }).click();
    await page.getByRole("link", { name: new RegExp(agreement.code) }).click();
    await expect(page.getByText(/terminated/i).first()).toBeVisible();
    await page.getByRole("button", { name: "Covered Spaces", exact: true }).click();
    await page.getByRole("link", { name: new RegExp(vacant.code) }).click();
    await expect(page.getByText(/QA Navigation Suite/).first()).toBeVisible();
    await page.getByRole("link", { name: ASSET_A }).first().click();
    await expect(page).toHaveURL(new RegExp(`/assets/${asset.id}`));

    await page.goto(`/entities/${asset.holdingEntityId}`);
    await expect(page.getByText(ENTITY_A).first()).toBeVisible();
    await expectDossierChrome(page, ["Overview", "Assets", "Ownership", "Activity"]);
  });

  test("shows chronological Activity on every dossier type after recorded events", async ({ page }) => {
    const entityName = uniqueLabel("QA Activity Entity");
    const createdEntity = await page.request.post("/api/v1/entities", {
      data: { legalName: entityName, notes: "Synthetic activity fixture" },
    });
    expect(createdEntity.ok(), await createdEntity.text()).toBeTruthy();
    const entity = (await createdEntity.json()) as { id: string };

    const createdAsset = await page.request.post("/api/v1/assets", {
      data: {
        holdingEntityId: entity.id,
        name: uniqueLabel("QA Activity Asset"),
        address: "Sample Activity Campus",
        assetClass: "commercial",
      },
    });
    expect(createdAsset.ok(), await createdAsset.text()).toBeTruthy();
    const asset = (await createdAsset.json()) as { id: string; name: string };

    const createdSpace = await page.request.post("/api/v1/spaces", {
      data: {
        assetId: asset.id,
        code: `QA-${Date.now().toString(36)}`,
        name: "QA Activity Space",
        spaceType: "commercial",
        effectiveFrom: "2026-01-01",
      },
    });
    expect(createdSpace.ok(), await createdSpace.text()).toBeTruthy();
    const space = (await createdSpace.json()) as { id: string };

    const createdParty = await page.request.post("/api/v1/parties", {
      data: {
        kind: "organization",
        displayName: uniqueLabel("QA Activity Party"),
        email: `qa.activity.${Date.now()}@example.com`,
        phone: "555-0155",
        roles: [{ role: "occupant", holdingEntityId: entity.id }],
      },
    });
    expect(createdParty.ok(), await createdParty.text()).toBeTruthy();
    const party = (await createdParty.json()) as { id: string };

    const createdAgreement = await page.request.post("/api/v1/agreements", {
      data: {
        holdingEntityId: entity.id,
        spaceIds: [space.id],
        parties: [{ partyId: party.id, role: "occupant" }],
        startDate: "2026-04-01",
        endDate: "2026-10-31",
        baseRentCents: 110000,
        depositCents: 110000,
        activate: true,
      },
    });
    expect(createdAgreement.ok(), await createdAgreement.text()).toBeTruthy();
    const agreement = (await createdAgreement.json()) as { id: string };

    const dossiers = [
      `/entities/${entity.id}`,
      `/assets/${asset.id}`,
      `/spaces/${space.id}`,
      `/parties/${party.id}`,
      `/agreements/${agreement.id}`,
    ];

    for (const path of dossiers) {
      await page.goto(path);
      await expect(page.getByRole("button", { name: "Activity", exact: true })).toBeVisible();
      const activity = await openLoadedActivity(page);
      expect(activity).not.toContain("No activity recorded yet.");
      expect(activity.toLowerCase()).toMatch(/audit|agreement|create|activ/);
    }

    await page.goto(`/agreements/${agreement.id}`);
    const agreementActivity = await openLoadedActivity(page);
    const stamps = [...agreementActivity.matchAll(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g)].map((match) => match[0]);
    const sorted = [...stamps].sort();
    expect(stamps).toEqual(sorted);
    expect(OWNER.email).toContain("@example.com");
  });
});
