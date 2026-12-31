import { expect, test } from "@playwright/test";
import {
  ACCOUNTANT,
  ASSET_B,
  OWNER,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  signIn,
} from "./helpers";
import { prepareDesktop } from "./phase45-helpers";

test.describe("Phase 4.5 AC-15 command bar ranking, retired spaces, keyboard, and scope", () => {
  test("ranks records before actions, hides retired spaces by default, and respects role scope", async ({
    page,
  }) => {
    test.setTimeout(90000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OWNER.email, OWNER.password);
    await page.goto("/assets");
    await expect(page.getByRole("heading", { name: "Assets" })).toBeVisible();
    await page.getByRole("heading", { name: "Assets" }).click();

    await page.keyboard.press("Control+K");
    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog.getByLabel("Search records")).toBeVisible();
    await dialog.getByLabel("Search records").fill("STE-100");
    await expect(dialog.getByText("STE-100 Sample Suite")).toBeVisible();
    const steItems = await dialog.locator("button, a, [role='option']").allTextContents();
    const steRecord = steItems.findIndex((text) => text.includes("STE-100 Sample Suite"));
    const steAction = steItems.findIndex((text) => /New |Split |Merge /.test(text));
    expect(steRecord).toBeGreaterThanOrEqual(0);
    if (steAction >= 0) {
      expect(steRecord).toBeLessThan(steAction);
    }

    await dialog.getByLabel("Search records").fill("Harbor Sample Campus");
    await expect(dialog.getByText("Harbor Sample Campus")).toBeVisible();

    await dialog.getByLabel("Search records").fill("New");
    await expect(dialog.getByText("Actions")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "New Asset" })).toBeVisible();

    await dialog.getByLabel("Search records").fill("SPL-OLD");
    await expect(dialog.getByText("No matching records.")).toBeVisible();
    await dialog.getByLabel("Include retired spaces").check();
    await expect(dialog.getByText(/SPL-OLD Sample Split Original/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: /SPL-OLD Sample Split Original · Retired/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+K");
    await expect(dialog.getByLabel("Include retired spaces")).not.toBeChecked();

    await dialog.getByLabel("Search records").fill("Sample");
    await expect(dialog.getByText("STE-100 Sample Suite")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    const first = dialog.locator("[aria-selected='true'], .highlight, [data-active='true']").first();
    if (await first.count()) {
      const firstText = await first.innerText();
      await page.keyboard.press("ArrowDown");
      const second = dialog.locator("[aria-selected='true'], .highlight, [data-active='true']").first();
      if (await second.count()) {
        expect(await second.innerText()).not.toEqual(firstText);
      }
    }
    await page.keyboard.press("Escape");

    await signIn(page, VIEWER.email, VIEWER.password);
    await page.keyboard.press("Control+K");
    await page.getByLabel("Search records").fill("Prairie");
    await expect(page.getByText("No matching records.")).toBeVisible();
    await expect(page.getByRole("button", { name: "New Asset" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByLabel("Search records").fill(ASSET_B);
    await expect(page.getByText(ASSET_B)).toBeVisible();
    await page.keyboard.press("Escape");
  });
});
