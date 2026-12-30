import { expect, test } from "@playwright/test";
import {
  APP_VIEWS,
  assertNoClientErrors,
  assertNoHorizontalOverflow,
  assertVisibleLabels,
  fileContains,
  gotoHash,
  monitorPage,
  readClientSources,
} from "./helpers.ts";

async function themeTokens(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      bg: style.getPropertyValue("--bg").trim(),
      fg: style.getPropertyValue("--fg").trim(),
      accent: style.getPropertyValue("--accent").trim(),
      stored: localStorage.getItem("sys.theme"),
      selected: (document.getElementById("theme-select") as HTMLSelectElement | null)?.value ?? "",
    };
  });
}

test.describe("AC-13 theme, layout, keyboard, labels, and client source", () => {
  test("switching Default and High Contrast changes CSS custom properties, makes no API request, and persists", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/dashboard");
    await expect(page.getByLabel("Theme")).toBeVisible();

    const before = await themeTokens(page);
    expect(before.bg).not.toEqual("");
    expect(before.stored === null || before.stored === "default").toBeTruthy();

    const apiBefore = monitor.apiRequests.length;
    await page.getByLabel("Theme").selectOption("high-contrast");
    await expect.poll(async () => (await themeTokens(page)).bg).not.toEqual(before.bg);
    const high = await themeTokens(page);
    expect(high.fg).not.toEqual(before.fg);
    expect(high.accent).not.toEqual(before.accent);
    expect(high.stored).toBe("high-contrast");
    expect(high.selected).toBe("high-contrast");
    expect(monitor.apiRequests.slice(apiBefore), "theme switch must not call the API").toEqual([]);

    await page.reload();
    await page.locator("main").waitFor();
    const reloaded = await themeTokens(page);
    expect(reloaded.stored).toBe("high-contrast");
    expect(reloaded.selected).toBe("high-contrast");
    expect(reloaded.bg).toBe(high.bg);
    expect(reloaded.fg).toBe(high.fg);

    const apiBeforeDefault = monitor.apiRequests.length;
    await page.getByLabel("Theme").selectOption("default");
    await expect.poll(async () => (await themeTokens(page)).bg).toBe(before.bg);
    const restored = await themeTokens(page);
    expect(restored.stored).toBe("default");
    expect(monitor.apiRequests.slice(apiBeforeDefault), "theme switch must not call the API").toEqual([]);

    assertNoClientErrors(monitor);
  });

  test("every view has zero horizontal overflow at 1280x800 and 390x844", async ({ page }) => {
    const monitor = monitorPage(page);
    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Lease agreement: Alex Tenant/ }).click();
    await expect(page).toHaveURL(/#\/agreements\//);
    const agreementHash = new URL(page.url()).hash;

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      for (const hash of [...APP_VIEWS, agreementHash]) {
        await gotoHash(page, hash);
        await assertNoHorizontalOverflow(page);
      }
    }

    assertNoClientErrors(monitor);
  });

  test("controls are keyboard-operable, inputs are labelled, and statuses are text", async ({
    page,
  }) => {
    const monitor = monitorPage(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    for (const hash of APP_VIEWS) {
      await gotoHash(page, hash);
      await assertVisibleLabels(page);
    }

    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Bay 1/ }).getByRole("button", { name: "Split" }).click();
    await assertVisibleLabels(page);
    await expect(page.getByRole("row", { name: /Bay 1/ })).toContainText("Active");
    await expect(page.getByRole("row", { name: /Main floor/ })).toContainText("Retired");

    await gotoHash(page, "#/payments");
    await expect(page.getByRole("row", { name: /ET-1001/ })).toContainText("Paid");
    await expect(page.getByRole("row", { name: /CHQ-1002/ })).toContainText("Partial");
    await expect(page.getByRole("row", { name: /CHQ-2001/ })).toContainText("NSF");
    await expect(page.getByRole("row", { name: /CAD 1,250.00/ }).filter({ hasText: "Held" })).toBeVisible();

    await gotoHash(page, "#/dashboard");
    await page.reload();
    await page.locator("main").waitFor();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    for (const name of ["Dashboard", "Hierarchy", "Map", "Documents", "Tenants", "Payments", "Expenses", "Reminders"]) {
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: name === "Documents" ? /Documents/ : name })).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Theme")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByLabel("Theme")).toHaveValue("high-contrast");
    await page.keyboard.press("ArrowUp");
    await expect(page.getByLabel("Theme")).toHaveValue("default");

    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Entity")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Property")).toBeFocused();
    await page.getByRole("button", { name: "Apply" }).focus();
    await expect(page.getByRole("button", { name: "Apply" })).toBeFocused();
    const applyOutline = await page.getByRole("button", { name: "Apply" }).evaluate((el) => {
      const style = getComputedStyle(el);
      return `${style.outlineStyle} ${style.outlineWidth}`;
    });
    expect(applyOutline).toContain("solid");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Expected Rent" })).toBeVisible();

    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Unit A/ }).focus();
    await expect(page.getByRole("row", { name: /Unit A/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/agreements\//);
    await expect(page.getByText("Individual: Alex Tenant")).toBeVisible();
    await assertVisibleLabels(page);

    await gotoHash(page, "#/tenants");
    await page.getByLabel("Name", { exact: true }).focus();
    await page.keyboard.type("Keyboard Tenant");
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Keyboard Tenant");

    assertNoClientErrors(monitor);
  });

  test("client source under public/ contains no innerHTML, insertAdjacentHTML, or document.write", () => {
    const sources = readClientSources("public").filter((path) => !path.split(/[\\/]/).includes("vendor"));
    expect(sources.length).toBeGreaterThan(0);
    const forbidden = ["innerHTML", "insertAdjacentHTML", "document.write"];
    const hits: string[] = [];
    for (const path of sources) {
      for (const needle of forbidden) {
        if (fileContains(path, needle)) {
          hits.push(`${path}: ${needle}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
