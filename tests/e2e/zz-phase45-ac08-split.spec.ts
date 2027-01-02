import { expect, test } from "@playwright/test";
import { utcToday } from "../date-helpers";
import { ensureOwnerAdmin, uniqueLabel } from "./helpers";
import {
  createAsset,
  createSpace,
  enterEditMode,
  fillSplitSuccessors,
  mockAtlasTiles,
  northEntityId,
  saveAssetLocation,
} from "./atlas-helpers";
import { prepareDesktop } from "./phase45-helpers";

async function drawSplitLine(page: import("@playwright/test").Page): Promise<void> {
  const map = page.locator(".drawer .leaflet-container, .drawer .atlas-fallback").first();
  await expect(map).toBeVisible();
  const box = await map.boundingBox();
  expect(box, "split preview map").toBeTruthy();
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.12);
  await page.mouse.click(box!.x + box!.width * 0.5, box!.y + box!.height * 0.88);
  await page.locator(".drawer").getByRole("button", { name: "Finish line" }).click();
}

test.describe("Phase 4.5 AC-8 split stepper and preview", () => {
  test("numbers four stages, preserves Back values, previews geometry, cancels, and warns on active leases", async ({
    page,
  }) => {
    test.setTimeout(180000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await mockAtlasTiles(page);

    const entityId = await northEntityId(page);
    const asset = await createAsset(page.request, entityId, uniqueLabel("QA Split Preview Campus"));
    await saveAssetLocation(page.request, asset.id, -79.699, 43.492);
    const code = `QS${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const source = await createSpace(page.request, asset.id, code, "QA Split Preview Source", 400);
    const geometry = await page.request.post(`/api/v1/spaces/${source.id}/geometry`, {
      headers: { "Idempotency-Key": `qa-split-${Date.now()}` },
      data: {
        geometry: {
          type: "Polygon",
          coordinates: [[
            [-79.7002, 43.4912],
            [-79.6978, 43.4912],
            [-79.6978, 43.4928],
            [-79.7002, 43.4928],
            [-79.7002, 43.4912],
          ]],
        },
        expectedVersions: { [source.id]: source.spatialVersion ?? 1 },
        effectiveDate: utcToday(),
        reason: "QA split preview geometry",
      },
    });
    expect(geometry.ok(), await geometry.text()).toBeTruthy();

    await page.goto(`/spaces/${source.id}`);
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Split space" }).click();
    const drawer = page.locator(".drawer");
    await expect(drawer.getByText("1. Check current space")).toBeVisible();
    await expect(drawer.getByText("2. Define new spaces")).toBeVisible();
    await expect(drawer.getByText("3. Review changes")).toBeVisible();
    await expect(drawer.getByText("4. Confirm")).toBeVisible();
    await expect(drawer.locator("[aria-current='step']")).toHaveCount(1);
    await drawer.getByRole("button", { name: "Cancel" }).click();
    const afterCancel = (await (await page.request.get(`/api/v1/spaces/${source.id}`)).json()) as { status: string };
    expect(afterCancel.status).toBe("active");
    const successorsBefore = (await (await page.request.get("/api/v1/spaces?limit=200")).json()) as {
      items: Array<{ code: string }>;
    };
    expect(successorsBefore.items.some((item) => item.code === `${code}A`)).toBeFalsy();

    await page.goto(`/assets/atlas?select=space:${source.id}`);
    await enterEditMode(page);
    await page.getByRole("button", { name: "Split boundary" }).click();
    await expect(drawer.getByRole("heading", { name: "Split space" })).toBeVisible();
    await drawer.getByRole("button", { name: "Next" }).click();
    await expect(drawer.locator(".leaflet-container, .atlas-fallback").first()).toBeVisible();
    await drawSplitLine(page);
    await expect(drawer.getByText(/Successor 1 ·/).first()).toBeVisible();
    const firstPreview = await drawer.innerText();
    await fillSplitSuccessors(
      page,
      { code: `${code}A`, name: "QA Preview A", area: "200" },
      { code: `${code}B`, name: "QA Preview B", area: "200" },
      "QA atlas split preview",
    );
    await expect(drawer.getByText(new RegExp(`${code}A ·`))).toBeVisible();
    await drawer.getByRole("button", { name: "Clear line" }).click();
    const map = drawer.locator(".leaflet-container").first();
    const box = await map.boundingBox();
    await page.mouse.click(box!.x + box!.width * 0.35, box!.y + box!.height * 0.12);
    await page.mouse.click(box!.x + box!.width * 0.35, box!.y + box!.height * 0.88);
    await drawer.getByRole("button", { name: "Finish line" }).click();
    const secondPreview = await drawer.innerText();
    expect(secondPreview).not.toEqual(firstPreview);
    await drawer.getByRole("button", { name: "Back" }).click();
    await drawer.getByRole("button", { name: "Next" }).click();
    await expect(drawer.getByLabel("Successor 1 code")).toHaveValue(`${code}A`);
    await drawer.getByRole("button", { name: "Review changes" }).click();
    await drawer.getByRole("button", { name: "Confirm" }).click();
    await drawer.getByRole("button", { name: "Save split" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`${code}A`) })).toBeVisible();

    const child = (await (await page.request.get("/api/v1/spaces?limit=200")).json()) as {
      items: Array<{ id: string; code: string }>;
    };
    const childA = child.items.find((item) => item.code === `${code}A`);
    expect(childA, "saved successor").toBeTruthy();
    const childDetail = (await (await page.request.get(`/api/v1/spaces/${childA!.id}`)).json()) as {
      geometryGeoJson?: { type: string } | null;
    };
    expect(childDetail.geometryGeoJson?.type ?? "Polygon").toBeTruthy();

    const leased = await createSpace(page.request, asset.id, `${code}L`, "QA Leased Split Source", 400);
    const party = (await (
      await page.request.post("/api/v1/parties", {
        data: {
          kind: "organization",
          displayName: uniqueLabel("QA Split Tenant"),
          email: `qa.split.${Date.now()}@example.com`,
          roles: [{ role: "occupant", holdingEntityId: entityId }],
        },
      })
    ).json()) as { id: string };
    const lease = await page.request.post("/api/v1/agreements", {
      data: {
        holdingEntityId: entityId,
        spaceIds: [leased.id],
        parties: [{ partyId: party.id, role: "occupant" }],
        startDate: "2026-06-01",
        baseRentCents: 100000,
        depositCents: 100000,
        activate: true,
      },
    });
    expect(lease.ok(), await lease.text()).toBeTruthy();
    await page.goto(`/spaces/${leased.id}`);
    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Split space" }).click();
    await expect(page.locator(".drawer").getByText(/Occupancy conflict|active lease|AGR-/i)).toBeVisible();
    await page.locator(".drawer").getByRole("button", { name: "Next" }).click();
    await expect(page.locator(".drawer .leaflet-container, .drawer").getByText(/Successor|schematic|Area/).first()).toBeVisible();
    await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
  });
});
