import { expect, test } from "@playwright/test";
import { AGREEMENT_A, SPACE_A, ensureOwnerAdmin, findByName, uniqueLabel } from "./helpers";
import {
  createAsset,
  createSpace,
  enterEditMode,
  fillSplitSuccessors,
  mockAtlasTiles,
  northEntityId,
  saveAssetLocation,
  utcToday,
} from "./atlas-helpers";

function displayDate(value: string): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [year, month, day] = value.split("-");
  return `${months[Number(month) - 1]} ${Number(day)}, ${year}`;
}

test.describe("AC-16 split, merge, cancel, footprints, and lineage", () => {
  test("splits from Map edit mode, merges from a Space Dossier, and keeps historical Agreement footprints", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    await mockAtlasTiles(page);
    page.on("dialog", (dialog) => dialog.accept());

    const entityId = await northEntityId(page);
    const asset = await createAsset(page.request, entityId, uniqueLabel("QA Split Campus"));
    await saveAssetLocation(page.request, asset.id, 12.36, 56.79);
    const sourceCode = `QA${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const source = await createSpace(page.request, asset.id, sourceCode, "QA Split Source", 400);

    await page.goto(`/assets/atlas?select=space:${source.id}`);
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.locator(".highlight")).toContainText(sourceCode);
    await enterEditMode(page);
    await page.getByRole("button", { name: "Split boundary" }).click();
    await expect(page.locator(".drawer").getByRole("heading", { name: "Split space" })).toBeVisible();
    await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
    const afterCancel = await page.request.get(`/api/v1/spaces/${source.id}`);
    expect(((await afterCancel.json()) as { status: string }).status).toBe("active");

    await page.goto(`/assets/atlas?select=space:${source.id}`);
    await expect(page.locator(".highlight")).toContainText(sourceCode);
    await enterEditMode(page);
    await page.getByRole("button", { name: "Split boundary" }).click();
    const drawer = page.locator(".drawer");
    await expect(drawer.getByRole("heading", { name: "Split space" })).toBeVisible();
    await expect(drawer.getByText(sourceCode)).toBeVisible();
    await drawer.getByRole("button", { name: "Next" }).click();
    await fillSplitSuccessors(
      page,
      { code: `${sourceCode}A`, name: "QA Split A", area: "200" },
      { code: `${sourceCode}B`, name: "QA Split B", area: "200" },
      "QA map split",
    );
    await drawer.getByRole("button", { name: "Review changes" }).click();
    await expect(drawer.getByText(`Split ${sourceCode} into ${sourceCode}A, ${sourceCode}B on ${displayDate(utcToday())}.`)).toBeVisible();
    await drawer.getByRole("button", { name: "Confirm" }).click();
    await drawer.getByRole("button", { name: "Save split" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`${sourceCode}A`) })).toBeVisible();
    await expect(page.getByRole("link", { name: sourceCode })).toBeVisible();

    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Merge with…" }).click();
    await expect(page.locator(".drawer").getByRole("heading", { name: "Merge spaces" })).toBeVisible();
    await page.locator(".drawer").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`${sourceCode}A`) })).toBeVisible();

    await page.getByRole("button", { name: "Actions" }).click();
    await page.getByRole("button", { name: "Merge with…" }).click();
    await page.locator(".drawer").getByLabel("Sibling").selectOption({ label: `${sourceCode}B QA Split B` });
    await page.locator(".drawer").getByRole("button", { name: "Next" }).click();
    await page.locator(".drawer").getByLabel("Merged code").fill(`${sourceCode}M`);
    await page.locator(".drawer").getByLabel("Merged name").fill("QA Merged Space");
    await page.locator(".drawer").getByLabel("Area (sq ft)").fill("400");
    await page.locator(".drawer").getByLabel("Reason").fill("QA dossier merge");
    await page.locator(".drawer").getByRole("button", { name: "Review" }).click();
    await expect(page.locator(".drawer").getByText(`Merge into ${sourceCode}M QA Merged Space on ${displayDate(utcToday())}.`)).toBeVisible();
    await page.locator(".drawer").getByRole("button", { name: "Confirm" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`${sourceCode}M`) })).toBeVisible();
    await expect(page.getByRole("link", { name: `${sourceCode}A` })).toBeVisible();
    await expect(page.getByRole("link", { name: `${sourceCode}B` })).toBeVisible();

    await page.goto(`/spaces/${source.id}`);
    await expect(page.getByText("Retired", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: `${sourceCode}A` })).toBeVisible();
    await expect(page.getByRole("link", { name: `${sourceCode}B` })).toBeVisible();

    const agreement = await findByName<{ id: string; code: string }>(
      page,
      "/api/v1/agreements?limit=200",
      "code",
      AGREEMENT_A,
    );
    await page.goto(`/agreements/${agreement.id}`);
    await page.getByRole("button", { name: "Covered Spaces" }).click();
    await expect(page.getByRole("link", { name: SPACE_A })).toBeVisible();
    await expect(page.getByText(/Footprint v/)).toBeVisible();
    await expect(
      page.getByText("Footprint recorded from the initial layout captured when map history began; earlier boundary changes were not tracked."),
    ).toBeVisible();
    await page.getByRole("link", { name: SPACE_A }).click();
    await expect(page.getByRole("heading", { name: SPACE_A })).toBeVisible();
  });
});
