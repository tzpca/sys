import { expect, test } from "@playwright/test";
import { ACCOUNTANT, ASSET_A, VIEWER, ensureOwnerAdmin, ensureRoleUsers, findByName, signIn } from "./helpers";
import { idempotencyKey, syntheticPdf, uploadViaApi, utcToday, waitForTriageFile } from "./vault-helpers";
import { seededEntity } from "./vault-helpers";

test.describe("AC-25 independent black-box Vault and Operations API coverage", () => {
  test("covers config, upload invariants, approval, signed URLs, operations, and RBAC", async ({
    page,
    playwright,
  }) => {
    await ensureOwnerAdmin(page);
    await ensureRoleUsers(page);
    const entity = await seededEntity(page);
    const asset = await findByName<{ id: string }>(page, "/api/v1/assets?limit=200", "name", ASSET_A);

    const config = await page.request.get("/api/v1/documents/config");
    expect(config.ok()).toBeTruthy();
    const configBody = (await config.json()) as {
      acceptedContentTypes: string[];
      maxUploadBytes: number;
      storageAvailable: boolean;
      categories: string[];
    };
    expect(configBody.acceptedContentTypes).toEqual(
      expect.arrayContaining(["application/pdf", "image/png", "image/jpeg", "image/webp"]),
    );
    expect(configBody.maxUploadBytes).toBe(10485760);
    expect(configBody.storageAvailable).toBeTruthy();
    expect(JSON.stringify(configBody)).not.toMatch(/SYS_VAULT|encryption|signing/i);

    const missingKey = await page.request.post("/api/v1/triage", {
      data: {
        holdingEntityId: entity.id,
        fileName: "missing-key.pdf",
        contentBase64: syntheticPdf("missing-key").toString("base64"),
      },
    });
    expect(missingKey.status()).toBe(400);

    const svg = await page.request.post("/api/v1/triage", {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        holdingEntityId: entity.id,
        fileName: "note.pdf",
        contentBase64: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64"),
      },
    });
    expect(svg.status()).toBe(400);

    const fileName = `qa-ac25-${Date.now()}.pdf`;
    const uploaded = await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName,
      marker: fileName,
      category: "correspondence",
      suggestedTarget: { targetType: "asset", targetId: asset.id, label: ASSET_A },
    });
    const vaultBefore = await page.request.get("/api/v1/vault/documents?limit=200");
    const vaultTotalBefore = ((await vaultBefore.json()) as { total: number }).total;
    const journalBefore = await page.request.get("/api/v1/ledger/entries?limit=1");
    const journalTotalBefore = journalBefore.ok() ? ((await journalBefore.json()) as { total: number }).total : 0;

    const item = await waitForTriageFile(page.request, fileName);
    const draft = await page.request.patch(`/api/v1/triage/${uploaded.id}`, {
      data: { expectedVersion: item.version, draft: { title: "QA AC25 Draft" } },
    });
    expect(draft.ok(), await draft.text()).toBeTruthy();
    const preview = await page.request.post(`/api/v1/triage/${uploaded.id}/preview`, {
      data: {
        expectedVersion: ((await draft.json()) as { version: number }).version,
        title: "QA AC25 Draft",
        category: "correspondence",
        links: [{ targetType: "asset", targetId: asset.id }],
        action: { type: "file_only" },
      },
    });
    expect(preview.ok(), await preview.text()).toBeTruthy();

    const vaultAfterDraft = await page.request.get("/api/v1/vault/documents?limit=200");
    expect(((await vaultAfterDraft.json()) as { total: number }).total).toBe(vaultTotalBefore);

    const latest = await page.request.get(`/api/v1/triage/${uploaded.id}`);
    const latestBody = (await latest.json()) as { version: number };
    const approved = await page.request.post(`/api/v1/triage/${uploaded.id}/approve`, {
      headers: { "Idempotency-Key": idempotencyKey() },
      data: {
        expectedVersion: latestBody.version,
        title: "QA AC25 Filed Letter",
        category: "correspondence",
        links: [{ targetType: "asset", targetId: asset.id }],
        action: { type: "file_only" },
      },
    });
    expect(approved.ok(), await approved.text()).toBeTruthy();
    const approvedBody = (await approved.json()) as { triage: { vaultDocumentId: string } };
    const vaultDoc = await page.request.get(`/api/v1/vault/documents/${approvedBody.triage.vaultDocumentId}`);
    expect(vaultDoc.ok()).toBeTruthy();
    const vaultBody = (await vaultDoc.json()) as { versions: Array<{ id: string }>; links: Array<{ targetId: string }> };
    expect(vaultBody.links.some((link) => link.targetId === asset.id)).toBeTruthy();

    const access = await page.request.post(
      `/api/v1/vault/documents/${approvedBody.triage.vaultDocumentId}/versions/${vaultBody.versions[0]!.id}/file-access`,
      { data: { purpose: "download" } },
    );
    expect(access.ok()).toBeTruthy();
    const fileUrl = ((await access.json()) as { url: string }).url;
    const file = await page.request.get(fileUrl);
    expect(file.ok()).toBeTruthy();
    expect(file.headers()["x-content-type-options"]).toBe("nosniff");
    expect(file.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(file.headers()["cache-control"]).toBe("private, no-store");

    const rejectName = `qa-ac25-reject-${Date.now()}.pdf`;
    const rejectedUpload = await uploadViaApi(page.request, {
      holdingEntityId: entity.id,
      fileName: rejectName,
      marker: rejectName,
    });
    const rejectItem = await waitForTriageFile(page.request, rejectName);
    const rejected = await page.request.post(`/api/v1/triage/${rejectedUpload.id}/reject`, {
      data: { expectedVersion: rejectItem.version, reason: "Synthetic QA reject" },
    });
    expect(rejected.ok(), await rejected.text()).toBeTruthy();
    const rejectedList = await page.request.get("/api/v1/triage?reviewState=rejected&limit=200");
    expect(
      ((await rejectedList.json()) as { items: Array<{ fileName: string }> }).items.some((row) => row.fileName === rejectName),
    ).toBeTruthy();

    const workOrder = await page.request.post("/api/v1/operations/work-orders", {
      data: { holdingEntityId: entity.id, assetId: asset.id, title: "QA AC25 Work Order" },
    });
    expect(workOrder.ok(), await workOrder.text()).toBeTruthy();
    const workOrderBody = (await workOrder.json()) as { id: string; version: number; status: string };
    const started = await page.request.post(`/api/v1/operations/work-orders/${workOrderBody.id}/transition`, {
      data: { expectedVersion: workOrderBody.version, status: "in_progress" },
    });
    expect(started.ok(), await started.text()).toBeTruthy();

    const maintenancePreview = await page.request.post("/api/v1/operations/maintenance-schedules/generate/preview");
    expect(maintenancePreview.ok()).toBeTruthy();
    const alerts = await page.request.get("/api/v1/operations/alerts");
    expect(alerts.ok()).toBeTruthy();
    const overview = await page.request.get("/api/v1/overview");
    expect(((await overview.json()) as { phase4?: unknown }).phase4).toBeTruthy();

    const journalAfter = await page.request.get("/api/v1/ledger/entries?limit=1");
    if (journalAfter.ok()) {
      expect(((await journalAfter.json()) as { total: number }).total).toBe(journalTotalBefore);
    }

    const anonymous = await playwright.request.newContext({
      baseURL: process.env.SYS_E2E_BASE_URL ?? "http://127.0.0.1:3000",
    });
    expect((await anonymous.get("/api/v1/documents/config")).status()).toBe(401);
    expect((await anonymous.get("/api/v1/operations/alerts")).status()).toBe(401);
    await anonymous.dispose();

    await signIn(page, VIEWER.email, VIEWER.password);
    expect((await page.request.get("/api/v1/triage")).status()).toBe(403);
    expect((await page.request.get("/api/v1/vault/documents")).ok()).toBeTruthy();
    expect(
      (
        await page.request.post("/api/v1/operations/alerts/not-an-alert/acknowledge")
      ).status(),
    ).toBeGreaterThanOrEqual(400);

    await signIn(page, ACCOUNTANT.email, ACCOUNTANT.password);
    expect(
      (
        await page.request.post("/api/v1/operations/work-orders", {
          data: { holdingEntityId: entity.id, assetId: asset.id, title: "Accountant blocked" },
        })
      ).status(),
    ).toBe(403);

    void utcToday;
  });
});
