import { expect, test } from "@playwright/test";
import { firstOfUtcMonthOffset, formatUtcDate, lastOfUtcMonthOffset, utcToday } from "../date-helpers";
import { AGREEMENT_A, findByName } from "./helpers";
import { DESKTOP, openSignedInContext } from "./phase45-helpers";

function timestampBits(text: string): { stamp: string; zone: string } {
  const match = text.match(
    /([A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M)(?:\s+([A-Z]{2,5}|GMT[+-]\d{1,2}|UTC[+-]?\d*))?/,
  );
  expect(match, `local timestamp in: ${text.slice(0, 400)}`).toBeTruthy();
  return { stamp: match![1]!, zone: match![2] ?? "" };
}

test.describe("Phase 4.5 AC-3 local timestamps and date-only values", () => {
  test("renders the same activity instant in each browser zone and keeps lease dates stable", async ({
    browser,
  }) => {
    test.setTimeout(90000);
    const today = utcToday();
    const expectedStart = firstOfUtcMonthOffset(today, -6);
    const expectedEnd = lastOfUtcMonthOffset(today, 6);
    const expectedStartLabel = formatUtcDate(expectedStart);
    const expectedEndLabel = formatUtcDate(expectedEnd);
    const toronto = await openSignedInContext(browser, "America/Toronto");
    const tokyo = await openSignedInContext(browser, "Asia/Tokyo");
    try {
      const agreement = await findByName<{ id: string; code: string; startDate?: string }>(
        toronto.page,
        "/api/v1/agreements?limit=200",
        "code",
        AGREEMENT_A,
      );
      const detail = (await (await toronto.page.request.get(`/api/v1/agreements/${agreement.id}`)).json()) as {
        startDate: string;
        endDate: string;
      };

      await toronto.page.setViewportSize(DESKTOP);
      await tokyo.page.setViewportSize(DESKTOP);

      await toronto.page.goto(`/agreements/${agreement.id}`);
      await toronto.page.getByRole("button", { name: "Activity", exact: true }).click();
      const torontoActivity = await toronto.page.locator("body").innerText();
      const torontoStamp = timestampBits(torontoActivity);
      const torontoTitle = await toronto.page.locator("[title]").evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("title") ?? "").join("\n"),
      );

      await tokyo.page.goto(`/agreements/${agreement.id}`);
      await tokyo.page.getByRole("button", { name: "Activity", exact: true }).click();
      const tokyoActivity = await tokyo.page.locator("body").innerText();
      const tokyoStamp = timestampBits(tokyoActivity);
      const tokyoTitle = await tokyo.page.locator("[title]").evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("title") ?? "").join("\n"),
      );

      expect(torontoStamp.stamp).not.toEqual(tokyoStamp.stamp);
      const torontoZone = `${torontoStamp.zone} ${torontoActivity} ${torontoTitle}`;
      const tokyoZone = `${tokyoStamp.zone} ${tokyoActivity} ${tokyoTitle}`;
      expect(torontoZone).toMatch(/EST|EDT|ET|Toronto|GMT-5|GMT-4|UTC-5|UTC-4/);
      expect(tokyoZone).toMatch(/JST|GMT\+9|UTC\+9|Tokyo/);

      await toronto.page.goto(`/agreements/${agreement.id}`);
      await tokyo.page.goto(`/agreements/${agreement.id}`);
      const torontoTerms = await toronto.page.locator("body").innerText();
      const tokyoTerms = await tokyo.page.locator("body").innerText();
      expect(torontoTerms).toContain(expectedStartLabel);
      expect(tokyoTerms).toContain(expectedStartLabel);
      expect(torontoTerms).toContain(expectedEndLabel);
      expect(tokyoTerms).toContain(expectedEndLabel);
      expect(detail.startDate).toBe(expectedStart);
      expect(detail.endDate).toBe(expectedEnd);

      await toronto.page.goto("/ledger");
      await toronto.page.getByRole("button", { name: "Journal", exact: true }).click();
      await tokyo.page.goto("/ledger");
      await tokyo.page.getByRole("button", { name: "Journal", exact: true }).click();
      const torontoLedger = await toronto.page.locator("body").innerText();
      const tokyoLedger = await tokyo.page.locator("body").innerText();
      const dateOnly = torontoLedger.match(/[A-Z][a-z]{2} \d{1,2}, \d{4}/);
      if (dateOnly) {
        expect(tokyoLedger).toContain(dateOnly[0]);
      }
    } finally {
      await toronto.close();
      await tokyo.close();
    }
  });
});
