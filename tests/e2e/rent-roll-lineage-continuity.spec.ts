import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { drawer, ensureOwnerAdmin, uniqueLabel, waitForWorkspace } from "./helpers";
import {
  createAsset,
  createSpace,
  fillSplitSuccessors,
  idempotencyKey,
  saveAssetLocation,
  utcToday,
} from "./atlas-helpers";

const RENT_CENTS = 100_000;
const DEPOSIT_CENTS = 50_000;
const PAYMENT_CENTS = 40_000;
const RENT = "CAD 1,000.00";
const DEPOSIT = "CAD 500.00";
const CHARGED = "CAD 1,000.00";
const PAID = "CAD 400.00";
const OUTSTANDING = "CAD 600.00";
const DOUBLED_RENT = "CAD 2,000.00";

type NamedId = { id: string; code?: string; name?: string; legalName?: string; displayName?: string };

function uniqueCode(prefix: string): string {
  return `${prefix}${randomBytes(3).toString("hex").toUpperCase()}`;
}

function firstOfUtcMonth(today = utcToday()): string {
  return `${today.slice(0, 8)}01`;
}

function yearStart(today = utcToday()): string {
  return `${today.slice(0, 4)}-01-01`;
}

async function expectOk(response: { ok: () => boolean; text: () => Promise<string> }, label: string): Promise<void> {
  expect(response.ok(), `${label}: ${await response.text()}`).toBeTruthy();
}

async function createIsolatedFixture(
  page: Page,
  options: { adjacentVacant?: boolean } = {},
): Promise<{
  entity: NamedId & { legalName: string };
  asset: NamedId & { name: string };
  leased: NamedId & { code: string; name: string };
  vacant?: NamedId & { code: string; name: string };
  party: NamedId & { displayName: string };
  agreement: NamedId & { code: string };
  chargeId: string;
  paymentId: string;
}> {
  await ensureOwnerAdmin(page);
  const today = utcToday();
  const entityName = uniqueLabel("QA Lineage Entity");
  const assetName = uniqueLabel("QA Lineage Campus");
  const partyName = uniqueLabel("QA Lineage Tenant");
  const leasedCode = uniqueCode("QL");
  const leasedName = "QA Lineage Suite";

  const entityResponse = await page.request.post("/api/v1/entities", { data: { legalName: entityName } });
  await expectOk(entityResponse, "create holding entity");
  const entity = (await entityResponse.json()) as NamedId & { legalName: string };

  const books = await page.request.post("/api/v1/ledger/books", {
    headers: { "Idempotency-Key": idempotencyKey() },
    data: { holdingEntityId: entity.id, periodStart: firstOfUtcMonth(today), currency: "CAD" },
  });
  await expectOk(books, "set up isolated ledger");

  const asset = await createAsset(page.request, entity.id, assetName);
  if (options.adjacentVacant) {
    await saveAssetLocation(page.request, asset.id, -79.701, 43.491);
  }

  const leased = await createSpace(page.request, asset.id, leasedCode, leasedName, 400);
  let vacant: (NamedId & { code: string; name: string }) | undefined;
  if (options.adjacentVacant) {
    vacant = await createSpace(page.request, asset.id, uniqueCode("QV"), "QA Lineage Vacant", 400);
    const leasedGeometry = await page.request.post(`/api/v1/spaces/${leased.id}/geometry`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        geometry: {
          type: "Polygon",
          coordinates: [[
            [-79.702, 43.490],
            [-79.701, 43.490],
            [-79.701, 43.492],
            [-79.702, 43.492],
            [-79.702, 43.490],
          ]],
        },
        expectedVersions: { [leased.id]: leased.spatialVersion ?? 1 },
        effectiveDate: today,
        reason: "QA lineage leased boundary",
      },
    });
    await expectOk(leasedGeometry, "save leased geometry");
    const vacantDetail = await page.request.get(`/api/v1/spaces/${vacant.id}`);
    await expectOk(vacantDetail, "load vacant space");
    const vacantBody = (await vacantDetail.json()) as { spatialVersion?: number };
    const vacantGeometry = await page.request.post(`/api/v1/spaces/${vacant.id}/geometry`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        geometry: {
          type: "Polygon",
          coordinates: [[
            [-79.701, 43.490],
            [-79.700, 43.490],
            [-79.700, 43.492],
            [-79.701, 43.492],
            [-79.701, 43.490],
          ]],
        },
        expectedVersions: { [vacant.id]: vacantBody.spatialVersion ?? 1 },
        effectiveDate: today,
        reason: "QA lineage vacant boundary",
      },
    });
    await expectOk(vacantGeometry, "save vacant geometry");
  }

  const partyResponse = await page.request.post("/api/v1/parties", {
    data: {
      kind: "organization",
      displayName: partyName,
      email: `qa.lineage.${randomBytes(4).toString("hex")}@example.com`,
      roles: [{ role: "occupant", holdingEntityId: entity.id }],
    },
  });
  await expectOk(partyResponse, "create tenant party");
  const party = (await partyResponse.json()) as NamedId & { displayName: string };

  const agreementResponse = await page.request.post("/api/v1/agreements", {
    data: {
      holdingEntityId: entity.id,
      spaceIds: [leased.id],
      parties: [{ partyId: party.id, role: "occupant" }],
      startDate: "2026-01-01",
      endDate: "2027-12-31",
      baseRentCents: RENT_CENTS,
      depositCents: DEPOSIT_CENTS,
      activate: true,
    },
  });
  await expectOk(agreementResponse, "activate agreement");
  const agreement = (await agreementResponse.json()) as NamedId & { code: string };

  const chargeResponse = await page.request.post("/api/v1/ledger/charges", {
    headers: { "Idempotency-Key": idempotencyKey() },
    data: {
      agreementId: agreement.id,
      chargeType: "rent",
      serviceStart: today,
      serviceEnd: today,
      dueDate: today,
    },
  });
  await expectOk(chargeResponse, "post rent charge");
  const charge = (await chargeResponse.json()) as { id: string; amountCents: number };
  expect(charge.amountCents).toBe(RENT_CENTS);

  const paymentResponse = await page.request.post("/api/v1/ledger/payments", {
    headers: { "Idempotency-Key": idempotencyKey() },
    data: {
      partyId: party.id,
      agreementId: agreement.id,
      amountCents: PAYMENT_CENTS,
      paymentDate: today,
      method: "cheque",
      reference: uniqueLabel("CHQ").replace(/\s+/g, "-"),
      allocations: [{ chargeId: charge.id, amountCents: PAYMENT_CENTS }],
    },
  });
  await expectOk(paymentResponse, "post partial payment");
  const payment = (await paymentResponse.json()) as { id: string };

  return {
    entity: { ...entity, legalName: entityName },
    asset: { ...asset, name: assetName },
    leased: { ...leased, code: leasedCode, name: leasedName },
    vacant,
    party: { ...party, displayName: partyName },
    agreement,
    chargeId: charge.id,
    paymentId: payment.id,
  };
}

async function spaceByCode(page: Page, assetId: string, code: string): Promise<{ id: string; code: string; name: string }> {
  const response = await page.request.get(`/api/v1/spaces?assetId=${assetId}&limit=200`);
  await expectOk(response, "list spaces");
  const items = ((await response.json()) as { items: Array<{ id: string; code: string; name: string }> }).items;
  const match = items.find((item) => item.code === code);
  expect(match, `space ${code}`).toBeTruthy();
  return match!;
}

async function openFilteredRentRoll(page: Page, entityName: string): Promise<void> {
  await page.goto("/agreements");
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Live Rent Roll" }).click();
  await expect(page.getByLabel("Holding Entity")).toBeVisible();
  await page.getByLabel("Holding Entity").selectOption({ label: entityName });
  await expect(page.getByRole("heading", { name: "Total for filtered results" })).toBeVisible();
}

async function expectContinuedRentRollRow(
  page: Page,
  spaceCode: string,
  agreementCode: string,
  tenantName: string,
): Promise<void> {
  const row = page.getByRole("row", { name: new RegExp(spaceCode) });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/occupied/i);
  await expect(row).toContainText(agreementCode);
  await expect(row).toContainText(tenantName);
  await expect(row).toContainText(RENT);
  await expect(row).toContainText(OUTSTANDING);
  await expect(row.getByText("Continued shared agreement")).toBeVisible();
}

async function expectDeduplicatedTotals(page: Page): Promise<void> {
  const totals = page.locator(".rent-roll-totals");
  await expect(totals.getByRole("heading", { name: "Total for filtered results" })).toBeVisible();
  await expect(totals).toContainText(`Rent ${RENT}`);
  await expect(totals).toContainText(`Deposit ${DEPOSIT}`);
  await expect(totals).toContainText(`Charged ${CHARGED}`);
  await expect(totals).toContainText(`Paid ${PAID}`);
  await expect(totals).toContainText(`Outstanding ${OUTSTANDING}`);
  await expect(totals).not.toContainText(DOUBLED_RENT);
}

async function expectSpaceDossierFinancials(
  page: Page,
  spaceId: string,
  agreementCode: string,
  tenantName: string,
): Promise<void> {
  await page.goto(`/spaces/${spaceId}`);
  await waitForWorkspace(page);
  await expect(page.getByText(/Current agreement:/)).toContainText(agreementCode);
  await expect(page.getByText(/Current tenants:/)).toContainText(tenantName);
  await page.getByRole("button", { name: "Current & Past Agreements" }).click();
  await expect(page.getByRole("link", { name: agreementCode })).toBeVisible();
  await page.getByRole("button", { name: "Financials", exact: true }).click();
  await expect(page.locator(".kpi").filter({ hasText: "Charges" })).toContainText(CHARGED);
  await expect(page.locator(".kpi").filter({ hasText: "Collections" })).toContainText(PAID);
  await expect(page.locator(".kpi").filter({ hasText: "Outstanding" })).toContainText(OUTSTANDING);
}

async function splitThroughUi(
  page: Page,
  spaceId: string,
  first: { code: string; name: string; area: string },
  second: { code: string; name: string; area: string },
): Promise<void> {
  await page.goto(`/spaces/${spaceId}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Split space" }).click();
  const panel = drawer(page);
  await expect(panel.getByRole("heading", { name: "Split space" })).toBeVisible();
  await expect(panel.getByText("Continuity is available for the occupying agreement.")).toBeVisible();
  await panel.getByRole("button", { name: "Next" }).click();
  await fillSplitSuccessors(page, first, second, "QA lineage split continue");
  await expect(panel.getByLabel("Occupancy")).toBeVisible();
  await panel.getByLabel("Occupancy").selectOption("continue");
  await panel.getByRole("button", { name: "Review changes" }).click();
  await panel.getByRole("button", { name: "Confirm" }).click();
  await expect(panel.getByText("Occupancy resolution: Continue occupancy")).toBeVisible();
  await panel.getByRole("button", { name: "Save split" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(first.code) })).toBeVisible();
}

async function mergeThroughUi(
  page: Page,
  sourceId: string,
  siblingLabel: string,
  merged: { code: string; name: string; area: string },
): Promise<void> {
  await page.goto(`/spaces/${sourceId}`);
  await waitForWorkspace(page);
  await page.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("button", { name: "Merge with…" }).click();
  const panel = drawer(page);
  await expect(panel.getByRole("heading", { name: "Merge spaces" })).toBeVisible();
  await panel.getByLabel("Sibling").selectOption({ label: siblingLabel });
  await panel.getByRole("button", { name: "Next" }).click();
  await panel.getByLabel("Merged code").fill(merged.code);
  await panel.getByLabel("Merged name").fill(merged.name);
  await panel.getByLabel("Area (sq ft)").fill(merged.area);
  await panel.getByLabel("Reason").fill("QA lineage merge continue");
  await panel.getByRole("button", { name: "Review" }).click();
  await expect(panel.getByText(/Merge into/)).toBeVisible();
  await expect(panel.getByLabel("Occupancy")).toBeVisible();
  await panel.getByLabel("Occupancy").selectOption("continue");
  await panel.getByRole("button", { name: "Confirm" }).click();
  await panel.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(merged.code) })).toBeVisible();
}

test.describe("Rent Roll split and merge continuity", () => {
  test("AC-10 split with Continue keeps shared agreement on Rent Roll, dossiers, and merge", async ({ page }) => {
    test.setTimeout(180000);
    const fixture = await createIsolatedFixture(page);
    const childA = { code: `${fixture.leased.code}A`, name: "QA Lineage A", area: "200" };
    const childB = { code: `${fixture.leased.code}B`, name: "QA Lineage B", area: "200" };

    await openFilteredRentRoll(page, fixture.entity.legalName);
    await expect(page.getByRole("row", { name: new RegExp(fixture.leased.code) })).toContainText(fixture.agreement.code);
    await expectDeduplicatedTotals(page);

    await splitThroughUi(page, fixture.leased.id, childA, childB);
    const successorA = await spaceByCode(page, fixture.asset.id, childA.code);
    const successorB = await spaceByCode(page, fixture.asset.id, childB.code);

    await openFilteredRentRoll(page, fixture.entity.legalName);
    await expectContinuedRentRollRow(page, childA.code, fixture.agreement.code, fixture.party.displayName);
    await expectContinuedRentRollRow(page, childB.code, fixture.agreement.code, fixture.party.displayName);
    await expect(page.getByRole("row", { name: new RegExp(childA.code) })).toContainText(RENT);
    await expect(page.getByRole("row", { name: new RegExp(childB.code) })).toContainText(RENT);
    await expectDeduplicatedTotals(page);

    await expectSpaceDossierFinancials(page, successorA.id, fixture.agreement.code, fixture.party.displayName);
    await expectSpaceDossierFinancials(page, successorB.id, fixture.agreement.code, fixture.party.displayName);

    const merged = { code: `${fixture.leased.code}M`, name: "QA Lineage Merged", area: "400" };
    await mergeThroughUi(page, successorA.id, `${childB.code} ${childB.name}`, merged);
    const successorM = await spaceByCode(page, fixture.asset.id, merged.code);

    await openFilteredRentRoll(page, fixture.entity.legalName);
    await expectContinuedRentRollRow(page, merged.code, fixture.agreement.code, fixture.party.displayName);
    await expect(page.getByRole("row", { name: new RegExp(childA.code) })).toHaveCount(0);
    await expect(page.getByRole("row", { name: new RegExp(childB.code) })).toHaveCount(0);
    await expectDeduplicatedTotals(page);
    await expectSpaceDossierFinancials(page, successorM.id, fixture.agreement.code, fixture.party.displayName);
  });

  test("AC-11 merge leased with adjacent vacant Continue keeps agreement until termination", async ({ page }) => {
    test.setTimeout(180000);
    const fixture = await createIsolatedFixture(page, { adjacentVacant: true });
    expect(fixture.vacant, "adjacent vacant space").toBeTruthy();
    const vacant = fixture.vacant!;
    const merged = { code: `${fixture.leased.code}M`, name: "QA Lineage Direct Merge", area: "800" };

    await mergeThroughUi(page, fixture.leased.id, `${vacant.code} ${vacant.name}`, merged);
    const successor = await spaceByCode(page, fixture.asset.id, merged.code);

    await openFilteredRentRoll(page, fixture.entity.legalName);
    await expectContinuedRentRollRow(page, merged.code, fixture.agreement.code, fixture.party.displayName);
    await expectDeduplicatedTotals(page);
    await expectSpaceDossierFinancials(page, successor.id, fixture.agreement.code, fixture.party.displayName);

    const today = utcToday();
    const pnl = await page.request.get(
      `/api/v1/ledger/reports/profit-and-loss?from=${yearStart(today)}&to=${today}&spaceId=${successor.id}&holdingEntityId=${fixture.entity.id}`,
    );
    await expectOk(pnl, "space-filtered P&L");
    const pnlBody = (await pnl.json()) as { totalsByCurrency?: { CAD?: { incomeCents?: number } } };
    expect(pnlBody.totalsByCurrency?.CAD?.incomeCents).toBe(RENT_CENTS);

    const cash = await page.request.get(
      `/api/v1/ledger/reports/cash-flow?from=${yearStart(today)}&to=${today}&spaceId=${successor.id}&holdingEntityId=${fixture.entity.id}`,
    );
    await expectOk(cash, "space-filtered cash flow");
    const cashBody = (await cash.json()) as { totalsByCurrency?: { CAD?: { inflowCents?: number } } };
    expect(cashBody.totalsByCurrency?.CAD?.inflowCents ?? 0).toBeGreaterThanOrEqual(PAYMENT_CENTS);

    const aging = await page.request.get(
      `/api/v1/ledger/aging?asOf=${today}&spaceId=${successor.id}`,
    );
    await expectOk(aging, "space-filtered aging");
    const agingBody = (await aging.json()) as { items: Array<{ agreementId: string }> };
    expect(agingBody.items.some((item) => item.agreementId === fixture.agreement.id)).toBeTruthy();

    await page.goto(`/agreements/${fixture.agreement.id}`);
    await waitForWorkspace(page);
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "End Agreement" }).click();
    await drawer(page).getByLabel("Move-out date").fill(today);
    await drawer(page).getByLabel("Reason").fill("QA lineage terminate");
    await drawer(page).getByRole("button", { name: "Review" }).click();
    await drawer(page).getByRole("button", { name: "Confirm Termination" }).click();
    await expect(page.getByText(/terminated/i).first()).toBeVisible();

    await openFilteredRentRoll(page, fixture.entity.legalName);
    const mergedRow = page.getByRole("row", { name: new RegExp(merged.code) });
    await expect(mergedRow).toBeVisible();
    await expect(mergedRow).toContainText(/vacant/i);
    await expect(mergedRow).not.toContainText(fixture.agreement.code);
    await expect(mergedRow.getByText("Continued shared agreement")).toHaveCount(0);
    await expect(page.locator(".rent-roll-totals")).toContainText("No agreement totals for the current filters.");
  });
});
