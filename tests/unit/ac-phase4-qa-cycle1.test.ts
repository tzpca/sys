import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setClockForTests } from "../../src/clock.js";
import {
  allocationsFromInputs,
  existingFileHref,
  fifoAllocations,
  readVaultListSearch,
  sanitizeApprovalLinks,
  vaultListSearchParams,
} from "../../src/modules/vault/approval-payload.js";
import { bootstrapAdmin, createTestApp, createUser, json, login, seedPortfolio } from "./helpers.js";
import { createActiveAgreement, idemHeaders, setupLedger } from "./phase2-helpers.js";
import { syntheticPdf, uploadFile, waitForTriage } from "./phase4-helpers.js";

describe("Phase 4 QA Cycle 1 fixes", () => {
  it("strips display-only link fields and keeps URL search params", () => {
    assert.deepEqual(
      sanitizeApprovalLinks([
        { targetType: "asset", targetId: "asset-1", label: "Harbor Sample Campus", explanation: "Suggested from the record you started on" },
      ]),
      [{ targetType: "asset", targetId: "asset-1" }],
    );
    const params = vaultListSearchParams({ section: "vault", q: "Sample", status: "all", selected: "doc-1" });
    assert.equal(params.toString(), "section=vault&q=Sample&status=all&selected=doc-1");
    assert.deepEqual(readVaultListSearch(params), {
      section: "vault",
      q: "Sample",
      status: "all",
      category: null,
      selected: "doc-1",
      doc: null,
    });
    assert.deepEqual(
      fifoAllocations([{ id: "c1", openCents: 4000 }, { id: "c2", openCents: 8000 }], 10000),
      [{ chargeId: "c1", amountCents: 4000 }, { chargeId: "c2", amountCents: 6000 }],
    );
    assert.deepEqual(
      allocationsFromInputs([{ id: "c1" }, { id: "c2" }], { c1: "2500", c2: "0" }),
      [{ chargeId: "c1", amountCents: 2500 }],
    );
  });

  it("rejects preview links with display keys and accepts sanitized links", async () => {
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const uploaded = await uploadFile(app, cookie, seeded.entityA.id, "lease.pdf", syntheticPdf("Lease for Harbor"), {
      category: "lease",
      suggestedTarget: { targetType: "asset", targetId: seeded.assetA.id, label: "Harbor Sample Campus" },
    });
    const item = await waitForTriage(app, cookie, uploaded.body.id);
    const dirty = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: item.version,
      title: "Lease",
      category: "lease",
      links: [{ targetType: "asset", targetId: seeded.assetA.id, label: "Harbor Sample Campus", explanation: "Suggested" }],
      action: { type: "file_only" },
    }, { cookie });
    assert.equal(dirty.status, 400);
    const clean = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: item.version,
      title: "Lease",
      category: "lease",
      links: sanitizeApprovalLinks([{ targetType: "asset", targetId: seeded.assetA.id, label: "Harbor Sample Campus", explanation: "Suggested" }]),
      action: { type: "file_only" },
    }, { cookie });
    assert.equal(clean.status, 200, JSON.stringify(clean.body));
    assert.equal(clean.body.createsLedgerEntry, false);
    await app.close();
  });

  it("previews cheque payment allocations and balanced ledger lines", async () => {
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const charge = await json(app, "POST", "/api/v1/ledger/charges", {
      agreementId: agreement.id, chargeType: "rent", serviceStart: "2026-01-01", serviceEnd: "2026-01-31", dueDate: "2026-01-01",
    }, idemHeaders(cookie));
    assert.equal(charge.status, 200, JSON.stringify(charge.body));
    const cheque = await uploadFile(app, cookie, seeded.entityA.id, "cheque.pdf", syntheticPdf("Cheque CHK-88 CAD 100.00"));
    const item = await waitForTriage(app, cookie, cheque.body.id);
    const preview = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: item.version,
      title: "Cheque",
      category: "cheque",
      reference: "CHK-88",
      links: [{ targetType: "agreement", targetId: agreement.id }],
      action: {
        type: "log_payment",
        payment: {
          partyId: seeded.party.id,
          agreementId: agreement.id,
          amountCents: 10000,
          paymentDate: "2026-01-16",
          method: "cheque",
          reference: "CHK-88",
          allocations: [{ chargeId: charge.body.id, amountCents: 10000 }],
        },
      },
    }, { cookie });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.createsLedgerEntry, true);
    assert.equal(preview.body.ledgerPreview.allocatedCents, 10000);
    assert.equal(preview.body.ledgerPreview.unappliedCents, 0);
    assert.ok(preview.body.ledgerPreview.lines.some((line: { accountCode: string; debitCents: number }) => line.accountCode === "1000" && line.debitCents === 10000));
    await app.close();
  });

  it("files a COI from triage and surfaces a Viewer expiry alert", async () => {
    setClockForTests(() => new Date("2026-06-01T00:00:00Z"));
    const { app } = await createTestApp();
    const { cookie: adminCookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, adminCookie);
    await createUser(app, adminCookie, { email: "viewer.coi@example.com", fullName: "Viewer", role: "viewer" });
    const viewerUser = (await json(app, "GET", "/api/v1/admin/users?limit=50", undefined, { cookie: adminCookie })).body.items.find((item: { email: string }) => item.email === "viewer.coi@example.com");
    await json(app, "PUT", `/api/v1/admin/users/${viewerUser.id}/scopes`, { holdingEntityIds: [seeded.entityA.id] }, { cookie: adminCookie });
    const uploaded = await uploadFile(app, adminCookie, seeded.entityA.id, "coi.pdf", syntheticPdf("Certificate of insurance policy POL-19"), { category: "coi" });
    const item = await waitForTriage(app, adminCookie, uploaded.body.id);
    const missing = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: item.version,
      title: "COI",
      category: "coi",
      action: { type: "save_coi" },
    }, { cookie: adminCookie });
    assert.equal(missing.status, 400);
    const preview = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: item.version,
      title: "COI",
      category: "coi",
      links: [{ targetType: "party", targetId: seeded.party.id }],
      action: {
        type: "save_coi",
        coi: {
          insuredPartyId: seeded.party.id,
          insurer: "Sample Mutual",
          policyNumber: "POL-19",
          effectiveDate: "2026-01-01",
          expiryDate: "2026-06-10",
        },
      },
    }, { cookie: adminCookie });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.coi.policyNumber, "POL-19");
    const approved = await json(app, "POST", `/api/v1/triage/${item.id}/approve`, {
      expectedVersion: item.version,
      title: "COI",
      category: "coi",
      links: [{ targetType: "party", targetId: seeded.party.id }],
      action: {
        type: "save_coi",
        coi: {
          insuredPartyId: seeded.party.id,
          insurer: "Sample Mutual",
          policyNumber: "POL-19",
          effectiveDate: "2026-01-01",
          expiryDate: "2026-06-10",
        },
      },
    }, idemHeaders(adminCookie));
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.ok(approved.body.created.coiId);
    const viewer = await login(app, "viewer.coi@example.com");
    const alerts = await json(app, "GET", "/api/v1/operations/alerts", undefined, { cookie: viewer.cookie });
    assert.equal(alerts.status, 200);
    assert.ok(alerts.body.items.some((alert: { label: string }) => /Insurance certificate expires/i.test(alert.label)));
    const overview = await json(app, "GET", "/api/v1/overview", undefined, { cookie: viewer.cookie });
    assert.ok(Number(overview.body.phase4.expiringOrExpiredCois) >= 1);
    setClockForTests(null);
    await app.close();
  });

  it("returns a vault document id on exact file duplicates so Open existing file can link", async () => {
    assert.equal(
      existingFileHref([
        { kind: "exact_file", triageItemId: "triage-1", title: "Existing uploaded file" },
        { kind: "exact_file", vaultDocumentId: "doc-1", title: "Receipt" },
      ]),
      "/vault/documents/doc-1",
    );
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const expenseAccount = (await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${seeded.entityA.id}&limit=200`, undefined, { cookie })).body.items.find((item: { code: string }) => item.code === "5000");
    const pdf = syntheticPdf("Receipt CAD 40.00 DUP-16");
    const first = await uploadFile(app, cookie, seeded.entityA.id, "receipt.pdf", pdf, { category: "receipt" });
    const item = await waitForTriage(app, cookie, first.body.id);
    const approved = await json(app, "POST", `/api/v1/triage/${item.id}/approve`, {
      expectedVersion: item.version,
      title: "Receipt DUP-16",
      category: "receipt",
      reference: "DUP-16",
      action: {
        type: "record_expense",
        expense: {
          holdingEntityId: seeded.entityA.id,
          accountId: expenseAccount.id,
          amountCents: 4000,
          expenseDate: "2026-01-15",
          paidNow: true,
          reference: "DUP-16",
        },
      },
    }, idemHeaders(cookie));
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const again = await uploadFile(app, cookie, seeded.entityA.id, "receipt.pdf", pdf, { category: "receipt" });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.ok(again.body.duplicates.some((hit: { vaultDocumentId?: string }) => hit.vaultDocumentId === approved.body.document.id));
    assert.equal(existingFileHref(again.body.duplicates), `/vault/documents/${approved.body.document.id}`);
    const listed = await json(app, "GET", "/api/v1/triage?reviewState=awaiting_review&limit=50", undefined, { cookie });
    const listedDup = listed.body.items.find((row: { id: string }) => row.id === again.body.id);
    assert.ok(listedDup.duplicates.some((hit: { vaultDocumentId?: string }) => hit.vaultDocumentId === approved.body.document.id));
    const expensesBefore = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses");
    const rejected = await json(app, "POST", `/api/v1/triage/${again.body.id}/reject`, { expectedVersion: again.body.version, reason: "Rejected as duplicate" }, { cookie });
    assert.equal(rejected.status, 200);
    const expensesAfter = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses");
    assert.equal(Number(expensesAfter?.n), Number(expensesBefore?.n));
    await app.close();
    await db.close();
  });
});
