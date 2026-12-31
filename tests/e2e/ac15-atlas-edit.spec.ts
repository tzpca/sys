import { expect, test } from "@playwright/test";
import {
  OPERATOR,
  ensureOwnerAdmin,
  ensureRoleUsers,
  signIn,
  uniqueLabel,
} from "./helpers";
import {
  createAsset,
  drawQuad,
  enterEditMode,
  mockAtlasTiles,
  northEntityId,
} from "./atlas-helpers";

test.describe("AC-15 Manager edit mode, location, draw, undo/redo, discard, and save", () => {
  test("sets an unlocated Asset location, draws and reshapes, discards one draft, and saves another through review", async ({
    page,
  }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    const entityId = await northEntityId(page);
    const assetName = uniqueLabel("QA Unlocated Atlas Yard");
    const asset = await createAsset(page.request, entityId, assetName);

    await signIn(page, OPERATOR.email, OPERATOR.password);
    await mockAtlasTiles(page);
    page.on("dialog", (dialog) => dialog.accept());

    await page.goto(`/assets/${asset.id}`);
    await expect(page.getByText(`${assetName} has no map location yet.`)).toBeVisible();
    await page.getByRole("link", { name: "View on map" }).click();
    await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
    await expect(page.getByText(`${assetName} has no map location yet.`)).toBeVisible();

    await enterEditMode(page);
    await page.getByLabel("Latitude").fill("56.782");
    await page.getByLabel("Longitude").fill("12.351");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/Before:.*After: pin 56\.782, 12\.351/)).toBeVisible();
    await page.getByRole("button", { name: "Confirm save" }).click();
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Draw boundary" })).toHaveCount(0);

    const located = await page.request.get(`/api/v1/assets/${asset.id}`);
    expect(located.ok()).toBeTruthy();
    expect(((await located.json()) as { hasLocation?: boolean }).hasLocation).toBeTruthy();

    await page.goto(`/assets/atlas?select=asset:${asset.id}`);
    await enterEditMode(page);
    await page.getByRole("button", { name: "Draw boundary" }).click();
    await drawQuad(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After: 4 boundary vertices/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After: 3 boundary vertices/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Redo" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After: 4 boundary vertices/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Reshape" })).toBeEnabled();
    await page.getByRole("button", { name: "Reshape" }).click();
    await expect(page.getByText("Reshape needs a saved polygon boundary.")).toHaveCount(0);
    const handle = page.locator(".leaflet-overlay-pane .leaflet-interactive").last();
    await handle.scrollIntoViewIfNeeded();
    const handleBox = await handle.boundingBox();
    expect(handleBox, "reshape handle").toBeTruthy();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox!.x + 18, handleBox!.y + 12);
    await page.mouse.up();

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After: 4 boundary vertices/)).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Discard" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Review" }).click();
    await page.locator(".drawer").getByRole("button", { name: "Discard" }).click();
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);

    const afterDiscard = await page.request.get(`/api/v1/assets/${asset.id}/spatial-history`);
    expect(afterDiscard.ok()).toBeTruthy();
    const discardHistory = (await afterDiscard.json()) as { versions: Array<{ versionNumber: number }> };
    const versionsAfterDiscard = discardHistory.versions.length;

    await enterEditMode(page);
    await page.getByRole("button", { name: "Draw boundary" }).click();
    await drawQuad(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/After: 4 boundary vertices/)).toBeVisible();
    await page.getByRole("button", { name: "Confirm save" }).click();
    await expect(page.getByText("Editing map boundaries")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Draw boundary" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Street" })).toBeVisible();

    const afterSave = await page.request.get(`/api/v1/assets/${asset.id}/spatial-history`);
    expect(afterSave.ok()).toBeTruthy();
    const saveHistory = (await afterSave.json()) as { versions: Array<{ versionNumber: number }> };
    expect(saveHistory.versions.length).toBeGreaterThan(versionsAfterDiscard);
  });
});
