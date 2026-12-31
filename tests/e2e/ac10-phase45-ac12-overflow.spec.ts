import { expect, test } from "@playwright/test";
import { assertNoHorizontalOverflow, ensureOwnerAdmin } from "./helpers";
import {
  DESKTOP,
  LAPTOP,
  MOBILE,
  loadSeedIds,
  prepareDesktop,
  setTheme,
  visitAc2Pages,
} from "./phase45-helpers";

test.describe("Phase 4.5 AC-12 overflow and Rent Roll nowrap", () => {
  test("keeps required pages free of horizontal page overflow and Rent Roll columns on one line", async ({
    page,
  }) => {
    test.setTimeout(240000);
    await prepareDesktop(page);
    await ensureOwnerAdmin(page);
    const ids = await loadSeedIds(page);

    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize(DESKTOP);
      await page.goto("/");
      await setTheme(page, theme);
      await visitAc2Pages(page, ids, async (label) => {
        await assertNoHorizontalOverflow(page);
        if (label === "Rent Roll") {
          await expect(page.getByRole("cell", { name: /STE-100/ })).toBeVisible();
          const metrics = await page.evaluate(() => {
            const table = document.querySelector("table");
            const wrap = table?.closest(".table-wrap") ?? table?.parentElement;
            const cells = [...(table?.querySelectorAll("td") ?? [])].map((cell) => {
              const text = cell.textContent?.replace(/\s+/g, " ").trim() ?? "";
              const interesting = /(?:^-?CAD\s[\d,]+\.\d{2}$|AGR-\d+|[A-Z][a-z]{2}\s\d{1,2},\s\d{4})/.test(text)
                && !/Sample |Holdings|Campus|Yard|Suite|Floor|Building|Stall|Residence|Office|Parcel|Storage/.test(text);
              const lineHeight = Number.parseFloat(getComputedStyle(cell).lineHeight) || 20;
              return {
                text,
                interesting,
                height: cell.getBoundingClientRect().height,
                whiteSpace: getComputedStyle(cell).whiteSpace,
                overflow: cell.scrollWidth > cell.clientWidth + 1,
                multiline: cell.getBoundingClientRect().height > lineHeight * 1.8 && getComputedStyle(cell).whiteSpace !== "nowrap",
              };
            });
            return {
              wrapScroll: wrap ? wrap.scrollWidth > wrap.clientWidth + 1 || (table?.scrollWidth ?? 0) > wrap.clientWidth + 1 : false,
              wrapWidth: wrap?.clientWidth ?? 0,
              tableWidth: table?.scrollWidth ?? 0,
              wrapped: cells.filter((cell) => cell.interesting && (cell.whiteSpace !== "nowrap" || cell.overflow || cell.multiline)),
            };
          });
          expect(metrics.wrapScroll, `${theme} Rent Roll table fits its container`).toBeFalsy();
          expect(metrics.wrapped, `${theme} Rent Roll codes, dates, and currency stay on one line`).toEqual([]);
        }
      });
    }

    for (const viewport of [LAPTOP, MOBILE]) {
      await page.setViewportSize(viewport);
      for (const path of ["/", "/assets", "/assets?view=hierarchy", "/assets/atlas", "/agreements", "/ledger", "/operations", "/vault", "/admin"]) {
        await page.goto(path);
        await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
        await assertNoHorizontalOverflow(page);
      }
      await page.goto("/agreements");
      await page.getByRole("button", { name: "Live Rent Roll" }).click();
      await assertNoHorizontalOverflow(page);
    }
  });
});
