import { expect, test } from "@playwright/test";
import { assertNoClientErrors, gotoHash, monitorPage } from "./helpers.ts";
import {
  attachGeometryFromList,
  cutAcrossZone,
  dashboardMoney,
  dragFirstVertex,
  openMap,
  parseAreaReadout,
  spaceByName,
  zone,
} from "./map-helpers.ts";

const ENTITY = "Map E2E Holdings";
const PROPERTY = "Map E2E Lot";
const OCCUPIED = "Map E2E Occupied";
const VACANT = "Map E2E Vacant";
const CHILD_EAST = "Map E2E East";
const CHILD_WEST = "Map E2E West";
const TENANT = "Map E2E Tenant Co";

test.describe("AC-7 attach geometry, edit vertices, and split polygons", () => {
  test("attaches geometry, edits vertices, and splits a mapped polygon without losing history", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const monitor = monitorPage(page);

    await gotoHash(page, "#/hierarchy");
    await page.locator("#entity-name").fill(ENTITY);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/entities") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create entity" }).click(),
    ]);
    await expect(page.getByText(`Entity: ${ENTITY}`)).toBeVisible();

    await page.locator("#property-entity").selectOption({ label: ENTITY });
    await page.locator("#property-name").fill(PROPERTY);
    await page.locator("#property-type").selectOption("commercial");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/properties") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create property" }).click(),
    ]);
    await expect(page.getByText(`Property: ${PROPERTY} (commercial)`)).toBeVisible();

    for (const spaceName of [OCCUPIED, VACANT]) {
      await page.locator("#space-property").selectOption({ label: PROPERTY });
      await page.locator("#space-name").fill(spaceName);
      await page.locator("#space-description").fill(`${spaceName} verbal space`);
      await page.locator("#space-type").selectOption("commercial");
      await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url().includes("/api/v1/spaces") &&
            response.request().method() === "POST" &&
            response.ok(),
        ),
        page.getByRole("button", { name: "Create space" }).click(),
      ]);
      await expect(page.getByRole("row", { name: new RegExp(spaceName) })).toBeVisible();
    }

    await gotoHash(page, "#/tenants");
    await page.locator("#tenant-type").selectOption("corporation");
    await page.locator("#tenant-name").fill(TENANT);
    await page.locator("#tenant-contact-name").fill("Riley Map");
    await page.locator("#tenant-contact-email").fill("riley.map@example.com");
    await page.locator("#tenant-contact-phone").fill("555-0177");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/tenants") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Save tenant" }).click(),
    ]);
    await expect(page.getByRole("row", { name: new RegExp(TENANT) })).toBeVisible();

    await gotoHash(page, "#/hierarchy");
    await expect(page.getByRole("heading", { name: "Hierarchy" })).toBeVisible();
    await page.locator("#lease-tenant").selectOption({ label: TENANT });
    const occupiedValue = await page
      .locator("#lease-spaces option", { hasText: OCCUPIED })
      .getAttribute("value");
    expect(occupiedValue).toBeTruthy();
    await page.locator("#lease-spaces").selectOption([occupiedValue!]);
    await page.locator("#lease-type").selectOption("fixed");
    await page.locator("#lease-rent").fill("125000");
    await page.locator("#lease-start").fill("2026-01-01");
    await page.locator("#lease-end").fill("2026-12-31");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/leases") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create lease" }).click(),
    ]);
    await expect(page.getByRole("heading", { name: "Hierarchy" })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(`Lease agreement: ${TENANT}`) })).toBeVisible();

    const occupiedBefore = await spaceByName(page, OCCUPIED);
    const vacantBefore = await spaceByName(page, VACANT);
    expect(occupiedBefore?.id).toBeTruthy();
    expect(vacantBefore?.id).toBeTruthy();
    expect(occupiedBefore?.geometryGeoJson ?? null).toBeNull();
    const moneyBefore = await dashboardMoney(page);

    await openMap(page);
    await expect(page.getByRole("button", { name: `${OCCUPIED} · commercial · OCCUPIED` })).toBeVisible();
    await expect(page.getByRole("button", { name: `${VACANT} · commercial · VACANT` })).toBeVisible();

    await attachGeometryFromList(page, `${OCCUPIED} · commercial · OCCUPIED`);
    await expect(zone(page, `${OCCUPIED}, OCCUPIED · ${TENANT}`)).toBeVisible();
    await expect(page.getByRole("button", { name: `${OCCUPIED} · commercial · OCCUPIED` })).toHaveCount(0);

    const occupiedAfterAttach = await spaceByName(page, OCCUPIED);
    expect(occupiedAfterAttach?.id).toBe(occupiedBefore!.id);
    expect(occupiedAfterAttach?.geometryGeoJson).toBeTruthy();
    expect(occupiedAfterAttach?.areaSqMeters).toBeGreaterThan(0);

    await zone(page, `${OCCUPIED}, OCCUPIED · ${TENANT}`).click();
    await expect(page).toHaveURL(/#\/agreements\/[0-9a-f-]+$/i);
    await expect(page.getByText(`Corporation: ${TENANT}`)).toBeVisible();
    await expect(page.getByText(OCCUPIED)).toBeVisible();

    await openMap(page);
    await attachGeometryFromList(page, `${VACANT} · commercial · VACANT`);
    await expect(zone(page, `${VACANT}, VACANT`)).toBeVisible();
    const vacantAfterAttach = await spaceByName(page, VACANT);
    expect(vacantAfterAttach?.id).toBe(vacantBefore!.id);

    await zone(page, `${VACANT}, VACANT`).click();
    await expect(page.getByText("Status: VACANT")).toBeVisible();
    const areaBeforeEdit = parseAreaReadout(
      (await page.locator("main").innerText()).split(`${VACANT}\n`)[1] ?? "",
    );

    await page.getByRole("button", { name: "Edit Vertices" }).first().click();
    await expect(page.locator("#map-status")).toContainText("Drag vertices");
    await dragFirstVertex(page, -28, -22);
    await expect
      .poll(async () => parseAreaReadout(await page.locator("main").innerText()).sqFt)
      .not.toEqual(areaBeforeEdit.sqFt);
    const areaAfterDrag = parseAreaReadout(await page.locator("main").innerText());
    expect(areaAfterDrag.acres).not.toEqual(areaBeforeEdit.acres);
    expect(areaAfterDrag.sqM).not.toEqual(areaBeforeEdit.sqM);

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect
      .poll(async () => (await spaceByName(page, VACANT))?.areaSqFt ?? 0)
      .not.toEqual(vacantAfterAttach!.areaSqFt);
    const vacantAfterEdit = await spaceByName(page, VACANT);
    expect(vacantAfterEdit?.id).toBe(vacantBefore!.id);

    await page.reload();
    await page.locator("#map-canvas").waitFor();
    await page.locator("#map-canvas").scrollIntoViewIfNeeded();
    await zone(page, `${VACANT}, VACANT`).click();
    const persisted = parseAreaReadout(
      (await page.locator("main").innerText()).split(`${VACANT}\n`)[1] ?? "",
    );
    expect(persisted).toEqual(areaAfterDrag);

    await page.getByRole("button", { name: "Split Polygon" }).first().click();
    await expect(page.locator("#map-status")).toContainText("cut line");
    await cutAcrossZone(page, `${VACANT}, VACANT`);
    await expect(page.locator("main")).toContainText(
      /Area: [0-9,]+ sq ft · [0-9.]+ acres · [0-9.]+ m² \| Area: [0-9,]+ sq ft · [0-9.]+ acres · [0-9.]+ m²/,
    );
    await page.locator("#map-split-date").fill("2026-07-01");
    await page.locator("#map-child-1-name").fill(CHILD_EAST);
    await page.locator("#map-child-2-name").fill(CHILD_WEST);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/split") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Submit" }).click(),
    ]);

    await expect(zone(page, `${CHILD_EAST}, VACANT`)).toBeVisible();
    await expect(zone(page, `${CHILD_WEST}, VACANT`)).toBeVisible();
    await expect(zone(page, `${VACANT}, VACANT`)).toHaveCount(0);
    await expect(page.getByRole("button", { name: `${CHILD_EAST} · VACANT` })).toBeVisible();
    await expect(page.getByRole("button", { name: `${CHILD_WEST} · VACANT` })).toBeVisible();

    await page.getByRole("button", { name: `${CHILD_EAST} · VACANT` }).click();
    await expect(page.locator("main")).toContainText(/sq ft/);
    await expect(page.locator("main")).toContainText(/acres/);
    await expect(page.locator("main")).toContainText(/m²/);
    await page.getByRole("button", { name: `${CHILD_WEST} · VACANT` }).click();
    await expect(page.locator("main")).toContainText(/sq ft/);

    await page.locator("#map-filter-retired").check();
    await expect(zone(page, `${VACANT}, RETIRED`)).toBeVisible();
    await expect(page.getByRole("button", { name: `${VACANT} · RETIRED` })).toBeVisible();

    const parentAfter = await spaceByName(page, VACANT);
    const childEast = await spaceByName(page, CHILD_EAST);
    const childWest = await spaceByName(page, CHILD_WEST);
    expect(parentAfter?.status).toBe("retired");
    expect(childEast?.areaSqMeters).toBeGreaterThan(0);
    expect(childWest?.areaSqMeters).toBeGreaterThan(0);
    expect(childEast?.id).not.toEqual(vacantBefore!.id);

    const moneyAfter = await dashboardMoney(page);
    expect(moneyAfter).toEqual(moneyBefore);

    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: new RegExp(`Lease agreement: ${TENANT}`) }).click();
    await expect(page.getByText(`Corporation: ${TENANT}`)).toBeVisible();
    await expect(page.getByText(OCCUPIED)).toBeVisible();
    await expect(page.getByText("Type: Fixed")).toBeVisible();

    await gotoHash(page, "#/dashboard");
    await expect(page.getByRole("heading", { name: "Expected Rent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "NOI" })).toBeVisible();

    assertNoClientErrors(monitor);
  });
});
