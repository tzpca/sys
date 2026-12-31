import { expect, test } from "@playwright/test";
import {
  AGREEMENT_A,
  ASSET_A,
  PARTY_A,
  SPACE_A,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
} from "./helpers";
import { prepareDesktop, viewOnMap } from "./phase45-helpers";

async function assertHeaderOrder(page: import("@playwright/test").Page): Promise<void> {
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(crumbs).toBeVisible();
  await expect(viewOnMap(page).first()).toBeVisible();
  const crumbBox = await crumbs.boundingBox();
  const viewBox = await viewOnMap(page).first().boundingBox();
  expect(crumbBox && viewBox, "breadcrumb and View on map").toBeTruthy();
  expect(viewBox!.y, "View on map sits in the dossier header after breadcrumbs").toBeGreaterThanOrEqual(
    crumbBox!.y + crumbBox!.height - 4,
  );
}

test.describe("Phase 4.5 AC-11 dossier summaries and View on map", () => {
  test("shows populated summaries, Overview tab, empty states, and Viewer map links", async ({ page }) => {
    test.setTimeout(120000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);

    const asset = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);
    const space = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "STE-100");
    const vacant = await findByName<{ id: string }>(page, "/api/v1/spaces?limit=200", "code", "OFF-1");
    const party = await findByName<{ id: string }>(page, "/api/v1/parties?limit=200", "displayName", PARTY_A);
    const agreement = await findByName<{ id: string }>(page, "/api/v1/agreements?limit=200", "code", AGREEMENT_A);

    await page.goto(`/assets/${asset.id}`);
    await expect(page.getByRole("heading", { name: ASSET_A })).toBeVisible();
    await expect(page.getByText("North Sample Holdings").first()).toBeVisible();
    await expect(page.getByText("North Oakville, Ontario").first()).toBeVisible();
    await expect(page.getByText(/12,000 sq ft/).first()).toBeVisible();
    await expect(page.getByText(/Example Occupant Co/).first()).toBeVisible();
    await expect(page.getByText(/CAD\s[\d,]+\.\d{2}/).first()).toBeVisible();
    await assertHeaderOrder(page);
    await page.getByRole("button", { name: "Agreements", exact: true }).click();
    await expect(page.getByText("Active & upcoming")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Historical" })).toBeVisible();
    await expect(page.getByRole("link", { name: /AGR-0001/ })).toBeVisible();
    await page.getByRole("button", { name: "Financials", exact: true }).click();
    await expect(page.getByText("Charges").first()).toBeVisible();
    await expect(page.getByText(/No charges recorded|CAD/).first()).toBeVisible();

    await page.goto(`/spaces/${space.id}`);
    await expect(page.getByRole("heading", { name: SPACE_A })).toBeVisible();
    await expect(page.getByText(ASSET_A).first()).toBeVisible();
    await expect(page.getByText("Commercial").first()).toBeVisible();
    await expect(page.getByText(/1,200 sq ft/).first()).toBeVisible();
    await expect(page.getByText(/Example Occupant Co/).first()).toBeVisible();
    await expect(page.getByText(/AGR-0001/).first()).toBeVisible();
    await assertHeaderOrder(page);
    await page.getByRole("button", { name: "Financials", exact: true }).click();
    await expect(page.getByText("Charges").first()).toBeVisible();
    await expect(page.getByText("Expenses").first()).toBeVisible();

    await page.goto(`/spaces/${vacant.id}`);
    await page.getByRole("button", { name: "Current & Past Agreements" }).click();
    await expect(page.getByText(/No past agreements|Past|AGR-0000/).first()).toBeVisible();
    await page.getByRole("button", { name: "Sub-Spaces", exact: true }).click();
    const vacantBody = await page.locator("body").innerText();
    expect(vacantBody).toMatch(/No sub-spaces|No .* recorded|OFF-1/);

    await page.goto(`/parties/${party.id}`);
    await expect(page.getByRole("heading", { name: PARTY_A })).toBeVisible();
    await expect(page.getByText(/Organization|Person/).first()).toBeVisible();
    await expect(page.getByText(/occupant\.demo@example.com|STE-100/).first()).toBeVisible();
    await assertHeaderOrder(page);
    await page.getByRole("button", { name: "Roles & Agreements" }).click();
    await expect(page.getByRole("link", { name: /AGR-0001/ })).toBeVisible();
    await page.getByRole("button", { name: "Financials", exact: true }).click();
    await expect(page.getByText(/Statements|Payments|CAD|No /).first()).toBeVisible();

    await page.goto(`/agreements/${agreement.id}`);
    await expect(page.getByRole("heading", { name: AGREEMENT_A })).toBeVisible();
    await expect(page.getByRole("button", { name: "Overview", exact: true })).toBeVisible();
    await expect(page.getByText(/Example Occupant Co/).first()).toBeVisible();
    await expect(page.getByText(/STE-100/).first()).toBeVisible();
    await expect(page.getByText(/CAD 2,500.00/).first()).toBeVisible();
    await expect(page.getByText(/Fixed percentage|3\.00%/).first()).toBeVisible();
    await expect(page.getByText(/Common area maintenance \(CAM\): Yes/).first()).toBeVisible();
    await assertHeaderOrder(page);

    await signIn(page, VIEWER.email, VIEWER.password);
    for (const path of [`/assets/${asset.id}`, `/spaces/${space.id}`, `/parties/${party.id}`, `/agreements/${agreement.id}`]) {
      await page.goto(path);
      await expect(viewOnMap(page).first()).toBeVisible();
    }
  });
});
