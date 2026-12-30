import { expect, test } from "@playwright/test";
import {
  assertNoClientErrors,
  assertNoHorizontalOverflow,
  fileContains,
  monitorPage,
  readClientSources,
} from "./helpers.ts";
import { documentRow, openDocuments, openReviewItem } from "./document-helpers.ts";

async function documentsThemeTokens(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const badge = document.querySelector("#document-list .badge, .review-list .badge, .review-detail .badge");
    const panel = document.querySelector("#document-list .panel, .review-queue .panel, main .panel");
    return {
      bg: root.getPropertyValue("--bg").trim(),
      fg: root.getPropertyValue("--fg").trim(),
      accent: root.getPropertyValue("--accent").trim(),
      stored: localStorage.getItem("sys.theme"),
      selected: (document.getElementById("theme-select") as HTMLSelectElement | null)?.value ?? "",
      badgeBg: badge ? getComputedStyle(badge).backgroundColor : "",
      badgeFg: badge ? getComputedStyle(badge).color : "",
      panelBg: panel ? getComputedStyle(panel).backgroundColor : "",
    };
  });
}

async function assertViewportFits(page: import("@playwright/test").Page): Promise<void> {
  await assertNoHorizontalOverflow(page);
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth, "scrollWidth <= innerWidth").toBeLessThanOrEqual(metrics.innerWidth);
}

test.describe("AC-9 documents theme, pure DOM, and responsive layout", () => {
  test("Default and High Contrast restyle the Vault and Review Queue", async ({ page }) => {
    const monitor = monitorPage(page);
    await openDocuments(page);
    await expect(page.getByRole("heading", { name: "Intake Review Queue" })).toBeVisible();
    await page.getByRole("row", { name: /Sample cheque|Sample receipt|QA / }).first().click();
    await expect(page.getByRole("heading", { name: "Review & Confirm" })).toBeVisible();

    const before = await documentsThemeTokens(page);
    expect(before.bg).not.toEqual("");
    expect(before.badgeBg).not.toEqual("");
    expect(before.panelBg).not.toEqual("");

    await page.getByLabel("Theme").selectOption("high-contrast");
    await expect.poll(async () => (await documentsThemeTokens(page)).bg).not.toEqual(before.bg);
    const high = await documentsThemeTokens(page);
    expect(high.fg).not.toEqual(before.fg);
    expect(high.accent).not.toEqual(before.accent);
    expect(high.badgeBg).not.toEqual(before.badgeBg);
    expect(high.badgeFg).not.toEqual(before.badgeFg);
    expect(high.panelBg).not.toEqual(before.panelBg);
    expect(high.stored).toBe("high-contrast");
    expect(high.selected).toBe("high-contrast");

    await page.getByLabel("Theme").selectOption("default");
    await expect.poll(async () => (await documentsThemeTokens(page)).bg).toEqual(before.bg);
    const restored = await documentsThemeTokens(page);
    expect(restored.fg).toEqual(before.fg);
    expect(restored.badgeBg).toEqual(before.badgeBg);
    expect(restored.panelBg).toEqual(before.panelBg);
    expect(restored.stored).toBe("default");

    assertNoClientErrors(monitor);
  });

  test("first-party public/js/documents source uses pure DOM APIs only", () => {
    const sources = readClientSources("public/js/documents");
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.some((path) => path.replaceAll("\\", "/").includes("js/documents/"))).toBeTruthy();
    const forbidden = ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"];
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

  test("Vault, Preview, and Review Queue fit 1280x800 and 390x844", async ({ page }) => {
    const monitor = monitorPage(page);
    const failed: string[] = [];
    page.on("response", (response) => {
      if (response.status() >= 400) {
        failed.push(`${response.status()} ${response.request().method()} ${response.url()}`);
      }
    });
    page.on("requestfailed", (request) => {
      failed.push(`failed ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ""}`);
    });

    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await openDocuments(page);
      await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Intake Review Queue" })).toBeVisible();
      await assertViewportFits(page);

      const previewTitle = (await documentRow(page, "Sample cheque").count())
        ? "Sample cheque"
        : ((await page.locator("#document-list article h3").first().textContent()) ?? "");
      expect(previewTitle.length).toBeGreaterThan(0);
      await documentRow(page, previewTitle).getByRole("button", { name: "Preview" }).click();
      await expect(page.locator("#document-detail .document-preview")).toBeVisible();
      await assertViewportFits(page);

      const reviewRow = page.locator(".review-list tbody tr").first();
      if (await reviewRow.count()) {
        await reviewRow.click();
        await expect(page.getByRole("heading", { name: "Review & Confirm" })).toBeVisible();
        await assertViewportFits(page);
      } else {
        await openReviewItem(page, previewTitle);
        await assertViewportFits(page);
      }
    }

    expect(failed, "failed network requests").toEqual([]);
    assertNoClientErrors(monitor);
  });
});
