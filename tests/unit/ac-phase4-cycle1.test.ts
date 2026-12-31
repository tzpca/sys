import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { redactSignedFileUrl } from "../../src/http.js";
import { bootstrapAdmin, createTestApp, createUser, json, login, seedPortfolio } from "./helpers.js";
import { accountByCode, createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";
import { syntheticPdf, uploadFile, waitForTriage } from "./phase4-helpers.js";

describe("Phase 4 Cycle 1 review fixes", () => {
  it("redacts signed document-file tokens from request URLs", () => {
    assert.equal(
      redactSignedFileUrl("/api/v1/document-files/abc.def?download=1"),
      "/api/v1/document-files/[redacted]?download=1",
    );
    assert.equal(
      redactSignedFileUrl("/api/v1/document-files/abc.def"),
      "/api/v1/document-files/[redacted]",
    );
  });

  it("returns 403 when a Viewer or Accountant reads restricted Triage activity", async () => {
    const { app } = await createTestApp();
    const { cookie: adminCookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, adminCookie);
    await createUser(app, adminCookie, { email: "viewer.cycle1@example.com", fullName: "Viewer", role: "viewer" });
    await createUser(app, adminCookie, { email: "acct.cycle1@example.com", fullName: "Accountant", role: "accountant_bookkeeper" });
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body.items.find((item: { email: string }) => item.email === "viewer.cycle1@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id] }, { cookie: adminCookie });
    const lease = await uploadFile(app, adminCookie, seeded.entityA.id, "lease.pdf", syntheticPdf("Lease document"), {
      category: "lease",
      suggestedTarget: { targetType: "asset", targetId: seeded.assetA.id, label: "Harbor Sample Campus" },
    });
    await waitForTriage(app, adminCookie, lease.body.id);
    const viewer = await login(app, "viewer.cycle1@example.com");
    const accountant = await login(app, "acct.cycle1@example.com");
    assert.equal((await json(app, "GET", `/api/v1/activity?targetType=triage_item&targetId=${lease.body.id}`, undefined, { cookie: viewer.cookie })).status, 403);
    assert.equal((await json(app, "GET", `/api/v1/activity?targetType=triage_item&targetId=${lease.body.id}`, undefined, { cookie: accountant.cookie })).status, 403);
    await app.close();
  });

  it("scopes pendingTriageCount and blocks exact financial duplicates even with an override", async () => {
    const { app } = await createTestApp();
    const { cookie: adminCookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, adminCookie);
    await setupLedger(app, adminCookie, seeded.entityA.id);
    await createActiveAgreement(app, adminCookie, seeded);
    await createUser(app, adminCookie, { email: "acct.dup@example.com", fullName: "Accountant", role: "accountant_bookkeeper" });
    await createUser(app, adminCookie, { email: "op.dup@example.com", fullName: "Operator", role: "operator_manager" });
    const operatorUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body.items.find((item: { email: string }) => item.email === "op.dup@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${operatorUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id] }, { cookie: adminCookie });
    const lease = await uploadFile(app, adminCookie, seeded.entityA.id, "lease.pdf", syntheticPdf("Lease for asset"), {
      category: "lease",
      suggestedTarget: { targetType: "asset", targetId: seeded.assetA.id },
    });
    await waitForTriage(app, adminCookie, lease.body.id);
    const accountant = await login(app, "acct.dup@example.com");
    const operator = await login(app, "op.dup@example.com");
    const accountantAsset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}`, undefined, { cookie: accountant.cookie });
    assert.equal(accountantAsset.body.pendingTriageCount, 0);
    const operatorAsset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}`, undefined, { cookie: operator.cookie });
    assert.equal(operatorAsset.body.pendingTriageCount, 1);

    const expenseAccount = await accountByCode(app, adminCookie, seeded.entityA.id, "5000");
    const first = await uploadFile(app, adminCookie, seeded.entityA.id, "receipt-a.pdf", syntheticPdf("Receipt A CAD 40.00"));
    const firstItem = await waitForTriage(app, adminCookie, first.body.id);
    const firstApprove = await json(app, "POST", `/api/v1/triage/${firstItem.id}/approve`, {
      expectedVersion: firstItem.version,
      title: "Receipt A",
      category: "receipt",
      reference: "R-DUP",
      links: [{ targetType: "party", targetId: seeded.party.id }],
      action: {
        type: "record_expense",
        expense: {
          holdingEntityId: seeded.entityA.id,
          vendorPartyId: seeded.party.id,
          accountId: expenseAccount.id,
          amountCents: 4000,
          expenseDate: "2026-01-15",
          paidNow: true,
          reference: "R-DUP",
          currency: "CAD",
        },
      },
    }, idemHeaders(adminCookie));
    assert.equal(firstApprove.status, 200, JSON.stringify(firstApprove.body));

    const second = await uploadFile(app, adminCookie, seeded.entityA.id, "receipt-b.pdf", syntheticPdf("Receipt B CAD 40.00"));
    const secondItem = await waitForTriage(app, adminCookie, second.body.id);
    const preview = await json(app, "POST", `/api/v1/triage/${secondItem.id}/preview`, {
      expectedVersion: secondItem.version,
      title: "Receipt B",
      category: "receipt",
      reference: "R-DUP",
      links: [{ targetType: "party", targetId: seeded.party.id }],
      action: {
        type: "record_expense",
        expense: {
          holdingEntityId: seeded.entityA.id,
          vendorPartyId: seeded.party.id,
          accountId: expenseAccount.id,
          amountCents: 4000,
          expenseDate: "2026-01-15",
          paidNow: true,
          reference: "R-DUP",
          currency: "CAD",
        },
      },
    }, { cookie: adminCookie });
    assert.equal(preview.status, 200);
    assert.ok(preview.body.duplicates.some((hit: { kind: string }) => hit.kind === "exact_financial"));
    const blocked = await json(app, "POST", `/api/v1/triage/${secondItem.id}/approve`, {
      expectedVersion: secondItem.version,
      title: "Receipt B",
      category: "receipt",
      reference: "R-DUP",
      duplicateOverrideReason: "Looks similar",
      links: [{ targetType: "party", targetId: seeded.party.id }],
      action: {
        type: "record_expense",
        expense: {
          holdingEntityId: seeded.entityA.id,
          vendorPartyId: seeded.party.id,
          accountId: expenseAccount.id,
          amountCents: 4000,
          expenseDate: "2026-01-15",
          paidNow: true,
          reference: "R-DUP",
          currency: "CAD",
        },
      },
    }, idemHeaders(adminCookie));
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, "duplicate_financial_record");
    await app.close();
  });
});
