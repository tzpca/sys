import { expect, test } from "@playwright/test";
import {
  OPERATOR,
  assertNoHorizontalOverflow,
  attachRuntimeGuards,
  ensureOwnerAdmin,
  ensureRoleUsers,
  signIn,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers";
import { openOperations, openTriageReview, openVault, pdfFile, uploadFromDrawer, waitForTriageFile } from "./vault-helpers";

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
] as const;

test.describe("AC-22 Vault and Operations layout, themes, and keyboard upload/review", () => {
  test("keeps triage, vault, and operations usable without overflow or runtime errors", async ({ page }) => {
    test.setTimeout(120000);
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    await signIn(page, OPERATOR.email, OPERATOR.password);
    const guards = attachRuntimeGuards(page);

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      for (const theme of ["light", "dark"] as const) {
        await page.goto("/");
        await waitForWorkspace(page);
        const current = await page.locator("html").getAttribute("data-theme");
        if (theme === "dark" && current !== "dark") {
          await page.getByRole("button", { name: /dark theme/i }).click();
        }
        if (theme === "light" && current === "dark") {
          await page.getByRole("button", { name: /light theme/i }).click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

        await openVault(page, "triage");
        await assertNoHorizontalOverflow(page);
        await openVault(page, "vault");
        await assertNoHorizontalOverflow(page);
        await openVault(page, "rejected");
        await assertNoHorizontalOverflow(page);
        await openOperations(page, "work-orders");
        await assertNoHorizontalOverflow(page);
        await openOperations(page, "maintenance");
        await assertNoHorizontalOverflow(page);
        await openOperations(page, "inspections");
        await assertNoHorizontalOverflow(page);
        await openOperations(page, "insurance");
        await assertNoHorizontalOverflow(page);
      }
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    const fileName = uniqueLabel("qa-ac22-key").replace(/\s+/g, "-") + ".pdf";
    await openVault(page, "triage");
    await page.getByRole("button", { name: "Upload document" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".drawer").getByRole("heading", { name: "Upload document" })).toBeVisible();
    await page.locator(".drawer").getByLabel("Holding Entity").focus();
    await page.keyboard.press("Enter");
    await uploadFromDrawer(page, pdfFile(fileName, fileName));
    await page.locator(".drawer").getByRole("link", { name: "Review this file" }).focus();
    await page.keyboard.press("Enter");
    await waitForWorkspace(page);
    await waitForTriageFile(page.request, fileName);
    await expect(page.getByRole("heading", { name: "Review uploaded file" })).toBeVisible();
    await page.getByLabel("Title").focus();
    await page.keyboard.type(" QA keyboard");
    await page.getByRole("button", { name: "Continue" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Choose where it belongs")).toBeVisible();
    await openTriageReview(page, fileName);
    await assertNoHorizontalOverflow(page);

    expect(guards.pageErrors, guards.pageErrors.join("\n")).toEqual([]);
    expect(guards.consoleErrors.filter((text) => !/Failed to load resource/i.test(text))).toEqual([]);
  });
});
