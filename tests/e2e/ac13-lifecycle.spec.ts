import { expect, test, type Page } from "@playwright/test";
import { addUtcDays, utcToday } from "../date-helpers";
import {
  assertDossierReadOnly,
  drawer,
  ensureOwnerAdmin,
  findByName,
  uniqueLabel,
} from "./helpers";

async function reviewAndSave(page: Page): Promise<void> {
  await drawer(page).getByRole("button", { name: "Review" }).click();
  await expect(drawer(page).getByRole("button", { name: "Save" })).toBeVisible();
  await drawer(page).getByRole("button", { name: "Save" }).click();
}

async function openAgreementAction(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name }).click();
}

test.describe("AC-13 guided drawers and lifecycle steppers", () => {
  test("creates entity, asset, nested spaces, and party, then runs move-in, renew, and move-out", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    const today = utcToday();
    const startDate = addUtcDays(today, -30);
    const endDate = addUtcDays(today, 180);
    const amendDate = addUtcDays(today, -20);
    const renewedEndDate = addUtcDays(today, 365);
    const moveOutDate = addUtcDays(today, -10);

    const entityName = uniqueLabel("QA Lifecycle Entity");
    const assetName = uniqueLabel("QA Lifecycle Asset");
    const partyName = uniqueLabel("QA Lifecycle Party");
    const partyEmail = `qa.lifecycle.${Date.now()}@example.com`;

    await page.goto("/admin");
    await page.getByRole("button", { name: "New Holding Entity" }).click();
    await drawer(page).getByLabel("Legal name").fill(entityName);
    await reviewAndSave(page);
    const entity = await findByName<{ id: string; legalName: string }>(
      page,
      "/api/v1/entities?limit=200",
      "legalName",
      entityName,
    );
    await expect(page).toHaveURL(new RegExp(`/entities/${entity.id}`));
    await expect(page.getByText(entityName).first()).toBeVisible();
    await assertDossierReadOnly(page);

    await page.goto("/assets");
    await page.getByRole("button", { name: "New Asset" }).click();
    await drawer(page).locator("label").filter({ hasText: /^Holding Entity/ }).locator("select").selectOption({
      label: entityName,
    });
    await drawer(page).getByLabel("Name", { exact: true }).fill(assetName);
    await drawer(page).getByLabel("Address").fill("Sample Lifecycle Campus");
    await drawer(page).getByLabel("Asset class").fill("mixed");
    await reviewAndSave(page);
    const asset = await findByName<{ id: string; name: string }>(
      page,
      "/api/v1/assets?limit=200",
      "name",
      assetName,
    );
    await expect(page).toHaveURL(new RegExp(`/assets/${asset.id}`));
    await expect(page.getByText(assetName).first()).toBeVisible();
    await assertDossierReadOnly(page);

    async function createSpace(code: string, name: string, type: string, parentId?: string) {
      await page.goto("/assets");
      await page.getByRole("button", { name: "New Space" }).click();
      await drawer(page).locator("label").filter({ hasText: /^Asset/ }).locator("select").selectOption({
        label: assetName,
      });
      if (parentId) {
        await drawer(page).getByLabel("Parent space id").fill(parentId);
      }
      await drawer(page).getByLabel("Code").fill(code);
      await drawer(page).getByLabel("Name", { exact: true }).fill(name);
      await drawer(page).locator("label").filter({ hasText: /^Type/ }).locator("select").selectOption(type);
      await drawer(page).getByLabel("Effective from").fill("2026-01-01");
      await reviewAndSave(page);
      const space = await findByName<{ id: string; code: string }>(
        page,
        "/api/v1/spaces?limit=200",
        "code",
        code,
      );
      await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}`));
      await expect(page.getByText(name).first()).toBeVisible();
      await assertDossierReadOnly(page);
      return space;
    }

    const suffix = Date.now().toString(36).slice(-4).toUpperCase();
    const building = await createSpace(`BQ-${suffix}`, "QA Building", "commercial");
    const floor = await createSpace(`FQ-${suffix}`, "QA Floor", "commercial", building.id);
    const suite = await createSpace(`SQ-${suffix}`, "QA Suite", "commercial", floor.id);
    await createSpace(`PQ-${suffix}`, "QA Stall", "parking", floor.id);

    await page.goto("/parties");
    await page.getByRole("button", { name: "New Party" }).click();
    await drawer(page).locator("label").filter({ hasText: /^Kind/ }).locator("select").selectOption("organization");
    await drawer(page).getByLabel("Display name").fill("Example Occupant Co");
    await drawer(page).getByLabel("Email").fill("occupant.demo@example.com");
    await expect(page.getByText(/Possible duplicate: Example Occupant Co/)).toBeVisible();
    await drawer(page).getByLabel("Display name").fill(partyName);
    await drawer(page).getByLabel("Email").fill(partyEmail);
    await drawer(page).locator("label").filter({ hasText: /^Holding Entity/ }).locator("select").selectOption({
      label: entityName,
    });
    await drawer(page).locator("label").filter({ hasText: /^Role/ }).locator("select").selectOption("occupant");
    await reviewAndSave(page);
    const party = await findByName<{ id: string; displayName: string }>(
      page,
      "/api/v1/parties?limit=200",
      "displayName",
      partyName,
    );
    await expect(page).toHaveURL(new RegExp(`/parties/${party.id}`));
    await expect(page.getByText(partyName).first()).toBeVisible();
    await assertDossierReadOnly(page);

    await page.goto("/agreements");
    await page.getByRole("button", { name: "New Agreement" }).click();
    await expect(page.getByRole("dialog", { name: "Create Agreement / Move-In" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Create Agreement / Move-In" }).getByText("Spaces")).toBeVisible();
    await drawer(page).locator("label").filter({ hasText: /^Holding Entity/ }).locator("select").selectOption({
      label: entityName,
    });
    await drawer(page).getByLabel(new RegExp(`SQ-${suffix} QA Suite`)).check();
    await drawer(page).getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("dialog", { name: "Create Agreement / Move-In" }).getByText("Parties")).toBeVisible();
    await drawer(page).locator("label").filter({ hasText: new RegExp(`^${partyName}`) }).locator("select").selectOption("occupant");
    await drawer(page).getByRole("button", { name: "Next" }).click();
    await drawer(page).getByLabel("Start date").fill(startDate);
    await drawer(page).getByLabel("End date").fill(endDate);
    await drawer(page).getByLabel("Base rent (CAD)").fill("1600.00");
    await drawer(page).getByLabel("Deposit (CAD)").fill("1600.00");
    await drawer(page).getByRole("button", { name: "Review" }).click();
    await expect(drawer(page).getByRole("button", { name: "Activate" })).toBeVisible();
    await drawer(page).getByRole("button", { name: "Activate" }).click();
    await expect(page).toHaveURL(/\/agreements\/[0-9a-f-]+$/);
    const agreementId = page.url().split("/agreements/")[1];
    const agreementResponse = await page.request.get(`/api/v1/agreements/${agreementId}`);
    expect(agreementResponse.ok()).toBeTruthy();
    const createdAgreement = (await agreementResponse.json()) as { id: string; code: string; status: string };
    expect(createdAgreement.status).toBe("active");
    await expect(page.getByText(createdAgreement.code).first()).toBeVisible();
    await assertDossierReadOnly(page);

    await openAgreementAction(page, "Renew or Escalate");
    await expect(page.getByText("Current terms")).toBeVisible();
    await drawer(page).getByRole("button", { name: "Next" }).click();
    await drawer(page).getByLabel("Effective date").fill(amendDate);
    await drawer(page).locator("label").filter({ hasText: /^Amendment type/ }).locator("select").selectOption("escalation");
    await drawer(page).getByLabel("Updated rent (CAD)").fill("1750.00");
    await drawer(page).getByLabel("Renewed end date").fill(renewedEndDate);
    await drawer(page).getByLabel("Reason").fill("QA lifecycle escalation");
    await drawer(page).getByRole("button", { name: "Review" }).click();
    await expect(page.getByText(/Before CAD 1,600.00 → after CAD 1,750.00/)).toBeVisible();
    await drawer(page).getByRole("button", { name: "Confirm Amendment" }).click();
    await expect(page).toHaveURL(new RegExp(`/agreements/${createdAgreement.id}`));
    await expect(page.getByText("CAD 1,750.00").first()).toBeVisible();
    await page.getByRole("button", { name: "Amendments", exact: true }).click();
    await expect(page.getByText(/v1 Initial · CAD 1,600.00/)).toBeVisible();
    await expect(page.getByText(/v2 /)).toBeVisible();
    await assertDossierReadOnly(page);

    await openAgreementAction(page, "End Agreement");
    await drawer(page).getByLabel("Move-out date").fill(moveOutDate);
    await drawer(page).getByLabel("Reason").fill("QA lifecycle move-out");
    await drawer(page).getByRole("button", { name: "Review" }).click();
    await expect(page.getByText(/released unless another active agreement covers them/)).toBeVisible();
    await drawer(page).getByRole("button", { name: "Confirm Termination" }).click();
    await expect(page).toHaveURL(new RegExp(`/agreements/${createdAgreement.id}`));
    await expect(page.getByText(/terminated/i).first()).toBeVisible();
    await assertDossierReadOnly(page);

    await page.goto(`/spaces/${suite.id}`);
    await page.getByRole("button", { name: "Current & Past Agreements" }).click();
    await expect(page.getByText(new RegExp(`${createdAgreement.code}.*terminated`, "i"))).toBeVisible();

    await page.goto("/agreements");
    await page.getByRole("button", { name: "Live Rent Roll" }).click();
    const suiteRow = page.getByRole("row", { name: new RegExp(`SQ-${suffix}`) });
    await expect(suiteRow).toContainText(/vacant/i);
  });
});
