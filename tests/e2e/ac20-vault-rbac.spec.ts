import { expect, test } from "@playwright/test";
import {
  ACCOUNTANT,
  ASSET_A,
  OPERATOR,
  VIEWER,
  ensureOwnerAdmin,
  ensureRoleUsers,
  findByName,
  signIn,
  uniqueLabel,
  waitForWorkspace,
} from "./helpers";
import {
  VAULT_SUBTITLE,
  openOperations,
  openVault,
  uploadViaApi,
  vaultDocumentByTitle,
} from "./vault-helpers";
import { seededEntity } from "./vault-helpers";

test.describe("AC-20 Viewer vault access, accountant inbox, and unauthorized API rejection", () => {
  test("keeps viewers read-only, limits accountants to financial triage, and rejects bad file access", async ({
    page,
    playwright,
  }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    const entity = await seededEntity(page);
    const asset = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);

    await signIn(page, OPERATOR.email, OPERATOR.password);
    const receiptName = uniqueLabel("qa-ac20-receipt").replace(/\s+/g, "-") + ".pdf";
    const pendingReceiptName = uniqueLabel("qa-ac20-pending").replace(/\s+/g, "-") + ".pdf";
    const leaseName = uniqueLabel("qa-ac20-lease").replace(/\s+/g, "-") + ".pdf";
    const receipt = await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName: receiptName,
      marker: receiptName,
      category: "receipt",
    });
    await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName: pendingReceiptName,
      marker: pendingReceiptName,
      category: "receipt",
    });
    await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName: leaseName,
      marker: leaseName,
      category: "lease",
    });

    const receiptItem = await page.request.get(`/api/v1/triage/${receipt.id}`);
    const receiptBody = (await receiptItem.json()) as { version: number };
    const filed = await page.request.post(`/api/v1/triage/${receipt.id}/approve`, {
      headers: { "Idempotency-Key": `qa-ac20-${receipt.id}` },
      data: {
        expectedVersion: receiptBody.version,
        title: "QA AC20 Filed Receipt",
        category: "receipt",
        links: [{ targetType: "asset", targetId: asset.id }],
        action: { type: "file_only" },
      },
    });
    expect(filed.ok(), await filed.text()).toBeTruthy();
    const vaultDoc = await vaultDocumentByTitle(page.request, "QA AC20 Filed Receipt");
    const dossier = await page.request.get(`/api/v1/vault/documents/${vaultDoc.id}`);
    const dossierBody = (await dossier.json()) as { versions: Array<{ id: string }> };
    const versionId = dossierBody.versions[0]!.id;

    await signIn(page, VIEWER.email, VIEWER.password);
    await page.getByRole("link", { name: "Inbox & Vault", exact: true }).click();
    await waitForWorkspace(page);
    await expect(page.getByRole("heading", { name: "Document Vault" })).toBeVisible();
    await expect(page.getByText(VAULT_SUBTITLE)).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload document" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Review this file" })).toHaveCount(0);
    await page.getByRole("link", { name: "QA AC20 Filed Receipt" }).click();
    await waitForWorkspace(page);
    await expect(page.locator("iframe, img, object")).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit details" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Archive" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Upload document" })).toHaveCount(0);

    await page.goto(`/assets/${asset.id}`);
    await waitForWorkspace(page);
    await expect(page.getByRole("button", { name: "Upload document" })).toHaveCount(0);
    await page.getByRole("button", { name: "Documents" }).click();
    await expect(page.getByRole("button", { name: "Upload document" })).toHaveCount(0);

    await openOperations(page, "work-orders");
    await expect(page.getByRole("button", { name: "Create work order" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Schedule inspection" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add insurance certificate" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);

    await page.keyboard.press("Control+K");
    await expect(page.getByLabel("Search records")).toBeVisible();
    await expect(page.getByRole("button", { name: "Upload document" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create work order" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Schedule inspection" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add insurance certificate" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    expect((await page.request.get("/api/v1/triage")).status()).toBe(403);
    expect(
      (
        await page.request.post("/api/v1/triage", {
          headers: { "Idempotency-Key": "qa-viewer-upload" },
          data: {
            holdingEntityId: entity.id,
            fileName: "viewer.pdf",
            contentBase64: Buffer.from("%PDF-1.4 viewer").toString("base64"),
          },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post("/api/v1/operations/work-orders", {
          data: { holdingEntityId: entity.id, assetId: asset.id, title: "Viewer blocked" },
        })
      ).status(),
    ).toBe(403);

    const viewerAccess = await page.request.post(
      `/api/v1/vault/documents/${vaultDoc.id}/versions/${versionId}/file-access`,
      { data: { purpose: "preview" } },
    );
    expect(viewerAccess.ok()).toBeTruthy();
    const viewerUrl = ((await viewerAccess.json()) as { url: string }).url;
    const preview = await page.request.get(viewerUrl);
    expect(preview.ok()).toBeTruthy();
    expect(preview.headers()["x-content-type-options"]).toBe("nosniff");
    expect(preview.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(preview.headers()["referrer-policy"]).toBe("no-referrer");
    expect(preview.headers()["cache-control"]).toBe("private, no-store");
    expect(preview.headers()["cross-origin-resource-policy"]).toBe("same-origin");
    expect(preview.headers()["content-disposition"]).toMatch(/^inline/);

    const downloadAccess = await page.request.post(
      `/api/v1/vault/documents/${vaultDoc.id}/versions/${versionId}/file-access`,
      { data: { purpose: "download" } },
    );
    const downloadUrl = ((await downloadAccess.json()) as { url: string }).url;
    const download = await page.request.get(downloadUrl);
    expect(download.headers()["content-disposition"]).toMatch(/^attachment/);

    const anonymous = await playwright.request.newContext({
      baseURL: process.env.SYS_E2E_BASE_URL ?? "http://127.0.0.1:3000",
    });
    expect((await anonymous.get("/api/v1/vault/documents")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/triage")).status()).toBe(401);
    expect((await anonymous.get(viewerUrl)).status()).toBe(401);
    await anonymous.dispose();

    await signIn(page, OPERATOR.email, OPERATOR.password);
    const stolen = await page.request.get(viewerUrl);
    expect(stolen.status()).toBe(403);
    const tampered = await page.request.get("/api/v1/document-files/aaaa.bbbb");
    expect(tampered.status()).toBe(403);

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    await openVault(page, "triage");
    await expect(page.getByText("Your Triage Inbox shows financial documents only.")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: pendingReceiptName })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: leaseName })).toHaveCount(0);
    const accountantInbox = await page.request.get("/api/v1/triage?limit=200");
    expect(accountantInbox.ok()).toBeTruthy();
    const accountantItems = ((await accountantInbox.json()) as { items: Array<{ fileName: string; sensitivity: string }> })
      .items;
    expect(accountantItems.some((item) => item.fileName === pendingReceiptName)).toBeTruthy();
    expect(accountantItems.some((item) => item.fileName === leaseName)).toBeFalsy();
    expect(accountantItems.every((item) => item.sensitivity === "financial")).toBeTruthy();
  });
});
