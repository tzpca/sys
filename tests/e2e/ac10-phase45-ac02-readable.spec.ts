import { expect, test } from "@playwright/test";
import { ensureOwnerAdmin } from "./helpers";
import {
  assertReadablePage,
  loadSeedIds,
  prepareDesktop,
  setTheme,
  visitAc2Pages,
} from "./phase45-helpers";

test.describe("Phase 4.5 AC-2 readable presentation", () => {
  test("shows human-readable values on every required screen in light and dark themes", async ({ page }) => {
    test.setTimeout(240000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    const ids = await loadSeedIds(page);

    const defects: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      await page.goto("/");
      await setTheme(page, theme);
      await visitAc2Pages(page, ids, async (label) => {
        if (label === "Document dossier missing from default seed") {
          defects.push(`${theme}: default seed has no document dossier`);
          return;
        }
        try {
          await assertReadablePage(page, `${theme} ${label}`);
        } catch (error) {
          defects.push(String(error));
        }
      });
    }

    const vault = (await (await page.request.get("/api/v1/vault/documents?limit=50")).json()) as {
      items: Array<{ id: string }>;
    };
    if (vault.items.length === 0) {
      defects.push("default seed includes a document dossier");
    }

    await page.goto("/operations?section=insurance");
    await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
    await expect(page.getByText(/Show all|Insurance certificate|Inspection scheduled/).first()).toBeVisible();
    const showAll = page.getByRole("button", { name: /Show all/ });
    if (await showAll.count()) {
      await showAll.click();
      await expect(page.getByText(/Inspection scheduled|Move-in inspection|move_in/).first()).toBeVisible();
    }
    const insurance = await page.locator("body").innerText();
    if (/\bmove_in\b/.test(insurance)) {
      defects.push('Operations Insurance shows raw snake_case "move_in"');
    }
    expect(defects, defects.join("\n")).toEqual([]);
  });
});
