import { expect, test } from "@playwright/test";
import {
  assertDataRequestsAreApiV1,
  assertNoClientErrors,
  gotoHash,
  monitorPage,
} from "./helpers.ts";

const ENTITY = "E2E Holdings";
const PROPERTY = "E2E Warehouse";
const SPACE = "E2E Floor";
const CHILD_NORTH = "E2E North";
const CHILD_SOUTH = "E2E South";
const TENANT = "E2E Tenant Co";

test.describe("AC-11 full MVP browser flow", () => {
  test("creates registry through expense and dashboard reflects KPIs, filters, and reminders", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const monitor = monitorPage(page);

    await gotoHash(page, "#/hierarchy");
    await expect(page.getByRole("heading", { name: "Hierarchy" })).toBeVisible();

    await page.locator("#entity-name").fill(ENTITY);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/entities") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create entity" }).click(),
    ]);
    await expect(page.getByText(`Entity: ${ENTITY}`)).toBeVisible();

    await page.locator("#property-entity").selectOption({ label: ENTITY });
    await page.locator("#property-name").fill(PROPERTY);
    await page.locator("#property-type").selectOption("commercial");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/properties") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create property" }).click(),
    ]);
    await expect(page.getByText(`Property: ${PROPERTY} (commercial)`)).toBeVisible();

    await page.locator("#space-property").selectOption({ label: PROPERTY });
    await page.locator("#space-name").fill(SPACE);
    await page.locator("#space-description").fill("Whole floor for E2E split");
    await page.locator("#space-type").selectOption("commercial");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/spaces") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create space" }).click(),
    ]);
    await expect(page.getByRole("row", { name: new RegExp(SPACE) })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(SPACE) })).toContainText("Active");

    await page.getByRole("row", { name: new RegExp(SPACE) }).getByRole("button", { name: "Split" }).click();
    await expect(page.getByRole("heading", { name: `Split ${SPACE}` })).toBeVisible();
    await page.locator("#split-date").fill("2026-06-01");
    await page.locator("#split-child-1-name").fill(CHILD_NORTH);
    await page.locator("#split-child-1-desc").fill("North E2E bay");
    await page.locator("#split-child-2-name").fill(CHILD_SOUTH);
    await page.locator("#split-child-2-desc").fill("South E2E bay");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/split") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Split space" }).click(),
    ]);
    await expect(page.getByRole("row", { name: new RegExp(SPACE) })).toContainText("Retired");
    await expect(page.getByRole("row", { name: new RegExp(SPACE) })).toContainText("2026-06-01");
    await expect(page.getByRole("row", { name: new RegExp(CHILD_NORTH) })).toContainText("Active");
    await expect(page.getByRole("row", { name: new RegExp(CHILD_SOUTH) })).toContainText("Active");

    await gotoHash(page, "#/tenants");
    await page.locator("#tenant-type").selectOption("corporation");
    await page.locator("#tenant-name").fill(TENANT);
    await page.locator("#tenant-contact-name").fill("Casey Contact");
    await page.locator("#tenant-contact-email").fill("casey.e2e@example.com");
    await page.locator("#tenant-contact-phone").fill("555-0166");
    await page.locator("#tenant-guarantor-name").fill("Morgan Guarantor");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/tenants") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Save tenant" }).click(),
    ]);
    await expect(page.getByRole("row", { name: new RegExp(TENANT) })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(TENANT) })).toContainText("Corporation");

    await gotoHash(page, "#/hierarchy");
    await page.locator("#lease-tenant").selectOption({ label: TENANT });
    const northValue = await page.locator("#lease-spaces option", { hasText: CHILD_NORTH }).getAttribute("value");
    const southValue = await page.locator("#lease-spaces option", { hasText: CHILD_SOUTH }).getAttribute("value");
    expect(northValue).toBeTruthy();
    expect(southValue).toBeTruthy();
    await page.locator("#lease-spaces").selectOption([northValue!, southValue!]);
    await page.locator("#lease-type").selectOption("fixed");
    await page.locator("#lease-rent").fill("200000");
    await page.locator("#lease-start").fill("2026-06-01");
    await page.locator("#lease-end").fill("2027-05-31");
    await page.locator("#lease-cam").check();
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/leases") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Create lease" }).click(),
    ]);
    await expect(page.getByRole("row", { name: new RegExp(`Lease agreement: ${TENANT}`) })).toHaveCount(2);

    await gotoHash(page, "#/payments");
    await expect(page.getByRole("heading", { name: "Payments" })).toBeVisible();
    const leaseOption = page.locator("#payment-lease option", { hasText: TENANT });
    await expect(leaseOption).toHaveCount(1);
    const leaseId = await leaseOption.getAttribute("value");
    expect(leaseId).toBeTruthy();

    await page.locator("#payment-lease").selectOption(leaseId!);
    await page.locator("#payment-expected").fill("200000");
    await page.locator("#payment-received").fill("50000");
    await page.locator("#payment-due").fill("2026-07-01");
    await page.locator("#payment-received-date").fill("2026-07-02");
    await page.locator("#payment-method").selectOption("cheque");
    await page.locator("#payment-status").selectOption("partial");
    await page.locator("#payment-reference").fill("CHQ-E2E-PARTIAL");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/payments") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Save payment" }).click(),
    ]);
    await expect(page.getByRole("row", { name: /CHQ-E2E-PARTIAL/ })).toContainText("Partial");
    await expect(page.getByRole("row", { name: /CHQ-E2E-PARTIAL/ })).toContainText("CAD 500.00");

    await page.locator("#payment-lease").selectOption(leaseId!);
    await page.locator("#payment-expected").fill("200000");
    await page.locator("#payment-received").fill("0");
    await page.locator("#payment-due").fill("2026-08-01");
    await page.locator("#payment-method").selectOption("cheque");
    await page.locator("#payment-status").selectOption("nsf");
    await page.locator("#payment-reference").fill("CHQ-E2E-NSF");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/payments") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Save payment" }).click(),
    ]);
    await expect(page.getByRole("row", { name: /CHQ-E2E-NSF/ })).toContainText("NSF");
    await expect(page.getByRole("row", { name: /CHQ-E2E-NSF/ })).toContainText("CAD 0.00");

    await gotoHash(page, "#/expenses");
    await page.locator("#expense-scope-type").selectOption("property");
    await expect(page.locator("#expense-scope-id option", { hasText: PROPERTY })).toHaveCount(1);
    await page.locator("#expense-scope-id").selectOption({ label: PROPERTY });
    await page.locator("#expense-category").selectOption("utilities");
    await page.locator("#expense-classification").selectOption("operating");
    await page.locator("#expense-frequency").selectOption("one_off");
    await page.locator("#expense-amount").fill("15000");
    await page.locator("#expense-date").fill("2026-07-15");
    await page.locator("#expense-vendor-name").fill("Example Utilities");
    await page.locator("#expense-vendor-contact").fill("billing@example.com");
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/api/v1/expenses") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Save expense" }).click(),
    ]);
    await expect(page.getByRole("row", { name: /Example Utilities/ })).toContainText("CAD 150.00");

    await gotoHash(page, "#/dashboard");
    await expect(page.getByRole("heading", { name: "Expected Rent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Received Rent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Total Expenses" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "NOI" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Net Cash Flow" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Occupancy %" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Vacancy %" })).toBeVisible();

    await page.locator("#filter-entity").selectOption({ label: ENTITY });
    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/v1/dashboard") && response.ok(),
      ),
      page.getByRole("button", { name: "Apply" }).click(),
    ]);

    const results = page.locator("#dashboard-results");
    await expect(results.getByRole("heading", { name: "Expected Rent" }).locator("xpath=..")).toContainText(
      "CAD 4,000.00",
    );
    await expect(results.getByRole("heading", { name: "Received Rent" }).locator("xpath=..")).toContainText(
      "CAD 500.00",
    );
    await expect(results.getByRole("heading", { name: "Total Expenses" }).locator("xpath=..")).toContainText(
      "CAD 150.00",
    );
    await expect(results.getByRole("heading", { name: "NOI" }).locator("xpath=..")).toContainText("CAD 350.00");
    await expect(results.getByRole("heading", { name: "Net Cash Flow" }).locator("xpath=..")).toContainText(
      "CAD 350.00",
    );
    await expect(results.getByRole("heading", { name: "Occupancy %" }).locator("xpath=..")).toContainText("100.00%");
    await expect(results.getByRole("heading", { name: "Vacancy %" }).locator("xpath=..")).toContainText("0.00%");
    await expect(results.getByText("Overdue rent: Rent due 2026-07-01 is overdue")).toBeVisible();
    await expect(results.getByText("Overdue rent: Rent due 2026-08-01 is overdue")).toBeVisible();

    await page.locator("#filter-from").fill("2026-07-01");
    await page.locator("#filter-to").fill("2026-07-31");
    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/v1/dashboard") && response.ok(),
      ),
      page.getByRole("button", { name: "Apply" }).click(),
    ]);
    await expect(results.getByRole("heading", { name: "Expected Rent" }).locator("xpath=..")).toContainText(
      "CAD 2,000.00",
    );
    await expect(results.getByRole("heading", { name: "Received Rent" }).locator("xpath=..")).toContainText(
      "CAD 500.00",
    );
    await expect(results.getByText("Overdue rent: Rent due 2026-07-01 is overdue")).toBeVisible();
    await expect(results.getByText("Overdue rent: Rent due 2026-08-01 is overdue")).toHaveCount(0);

    await page.locator("#filter-space-type").selectOption("parking");
    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/v1/dashboard") && response.ok(),
      ),
      page.getByRole("button", { name: "Apply" }).click(),
    ]);
    await expect(results.getByRole("heading", { name: "Expected Rent" }).locator("xpath=..")).toContainText(
      "CAD 0.00",
    );

    await gotoHash(page, "#/reminders");
    await page.locator("#reminder-as-of").fill("2026-08-15");
    await page.locator("#reminder-window").fill("30");
    await Promise.all([
      page.waitForResponse(
        (response) => response.url().includes("/api/v1/reminders") && response.ok(),
      ),
      page.getByRole("button", { name: "Apply" }).click(),
    ]);
    await expect(page.getByRole("heading", { name: "Overdue rent" })).toBeVisible();
    await expect(page.getByText("2026-07-01: Rent due 2026-07-01 is overdue")).toBeVisible();
    await expect(page.getByText("2026-08-01: Rent due 2026-08-01 is overdue")).toBeVisible();

    assertDataRequestsAreApiV1(monitor);
    assertNoClientErrors(monitor);
  });
});
