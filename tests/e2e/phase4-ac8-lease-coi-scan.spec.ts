import { expect, test } from "@playwright/test";
import {
  assertDataRequestsAreApiV1,
  assertNoClientErrors,
  gotoHash,
  monitorPage,
} from "./helpers.ts";
import {
  apiJson,
  filterReviewStatus,
  openDocuments,
  openReviewItem,
  scanDocument,
  textFile,
  uploadDocument,
} from "./document-helpers.ts";

const COI_TITLE = "QA AC8 COI";
const INSURER = "QA AC8 Shield Mutual";
const POLICY = "POL-AC8-88";
const EXPIRY = "2027-09-30";

type Lease = {
  id: string;
  startDate: string;
  cois: Array<{ insurer: string; policyRef: string | null; expiryDate: string }>;
};
type Tenant = { id: string; name: string };

test.describe("AC-8 lease and COI scan confirm flow", () => {
  test("scans a COI, confirms edited metadata, and shows it on the agreement", async ({ page }) => {
    test.setTimeout(90_000);
    const monitor = monitorPage(page);

    const tenants = await apiJson<Tenant[]>(page, "/api/v1/tenants");
    const casey = tenants.find((tenant) => tenant.name === "Casey Grower");
    expect(casey).toBeTruthy();
    const leases = await apiJson<Lease[]>(page, "/api/v1/leases");
    const caseyLease = leases.find((lease) => lease.startDate === "2025-03-01");
    expect(caseyLease).toBeTruthy();
    const coiCountBefore = caseyLease?.cois.length ?? 0;

    await openDocuments(page);
    await uploadDocument(page, {
      file: textFile(
        "qa-ac8-coi.txt",
        "Insurer: QA AC8 Shield Mutual\nPolicy: POL-AC8-88\nExpiry: 2027-09-30\n",
      ),
      category: "coi",
      title: COI_TITLE,
    });
    await scanDocument(page, COI_TITLE);

    await filterReviewStatus(page, "pending");
    await expect(page.getByRole("row", { name: new RegExp(COI_TITLE) })).toContainText("PENDING");
    await expect(page.getByRole("row", { name: new RegExp(COI_TITLE) })).toContainText(
      "Update Lease / COI Metadata",
    );

    await openReviewItem(page, COI_TITLE);
    await expect(page.locator(".review-detail")).toContainText("PENDING");
    await expect(page.locator(".review-detail pre.document-preview-text")).toContainText(
      "Insurer: QA AC8 Shield Mutual",
    );
    await expect(page.locator("#review-action")).toHaveValue("update_lease_coi");
    await expect(page.getByLabel("Insurer")).toHaveValue(INSURER);
    await expect(page.getByLabel("Policy reference")).toHaveValue(POLICY);
    await expect(page.getByLabel("Expiry date")).toHaveValue(EXPIRY);

    await page.locator("#review-lease").selectOption({ label: "Casey Grower · 2025-03-01" });
    await page.getByLabel("Insurer").fill(INSURER);
    await page.getByLabel("Policy reference").fill(POLICY);
    await page.getByLabel("Expiry date").fill(EXPIRY);
    await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes("/confirm") &&
          response.request().method() === "POST" &&
          response.ok(),
      ),
      page.getByRole("button", { name: "Confirm & Apply" }).click(),
    ]);
    await expect(page.getByRole("button", { name: "Confirm & Apply" })).toHaveCount(0);

    await filterReviewStatus(page, "confirmed");
    await expect(page.getByRole("row", { name: new RegExp(COI_TITLE) })).toContainText("CONFIRMED");

    const updatedLease = await apiJson<Lease>(page, `/api/v1/leases/${caseyLease?.id}`);
    expect(updatedLease.cois.length).toBe(coiCountBefore + 1);
    expect(
      updatedLease.cois.some(
        (coi) => coi.insurer === INSURER && coi.policyRef === POLICY && coi.expiryDate === EXPIRY,
      ),
    ).toBeTruthy();

    await gotoHash(page, "#/hierarchy");
    await page.getByRole("row", { name: /Lease agreement: Casey Grower/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/agreements/${caseyLease?.id}`));
    await expect(page.getByRole("heading", { name: "Agreement" })).toBeVisible();
    await expect(page.getByText("Individual: Casey Grower")).toBeVisible();
    await expect(page.getByText(`${INSURER} · ${POLICY} · expires ${EXPIRY}`)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Linked documents" })).toBeVisible();
    await expect(page.getByRole("link", { name: `${COI_TITLE} · COI` })).toBeVisible();

    await page.reload();
    await expect(page.getByText(`${INSURER} · ${POLICY} · expires ${EXPIRY}`)).toBeVisible();
    await expect(page.getByRole("link", { name: `${COI_TITLE} · COI` })).toBeVisible();

    assertDataRequestsAreApiV1(monitor);
    assertNoClientErrors(monitor);
  });
});
