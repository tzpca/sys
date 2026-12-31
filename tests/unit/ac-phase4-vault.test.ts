import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import SwaggerParser from "@apidevtools/swagger-parser";
import { migrate } from "../../src/db/migrate.js";
import { openSqlite } from "../../src/db/sqlite.js";
import { openApiYamlPath } from "../../src/paths.js";
import { setClockForTests } from "../../src/clock.js";
import { LocalEncryptedStorageAdapter, MemoryStorageAdapter, setStorageAdapterForTests } from "../../src/modules/vault/storage.js";
import { bootstrapAdmin, createTestApp, json, seedPortfolio } from "./helpers.js";
import { idemHeaders, setupLedger, accountByCode, createActiveAgreement } from "./phase2-helpers.js";
import { b64, syntheticPdf, syntheticPng, uploadFile, waitForTriage } from "./phase4-helpers.js";

describe("Phase 4 vault AC-1 to AC-6 and AC-12", () => {
  it("AC-1 applies 0004 idempotently and preserves Phase 1-3 data", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    await seedPortfolio(app, cookie);
    const beforeAudit = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events");
    const beforeJournal = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries");
    const first = await migrate(db);
    const second = await migrate(db);
    assert.deepEqual(first, []);
    assert.deepEqual(second, []);
    const tables = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'")).map((row) => row.name);
    for (const table of ["stored_files", "triage_items", "vault_documents", "work_orders", "cois", "alert_acknowledgements"]) {
      assert.ok(tables.includes(table), table);
    }
    await db.run(
      `INSERT INTO audit_events (id, actor_user_id, actor_role, action, target_type, target_id, holding_entity_id, category, before_json, after_json, correlation_id, occurred_at)
       VALUES ('phase4-audit', NULL, NULL, 'document.test', 'vault_document', 'x', NULL, 'document', NULL, NULL, 'c', '2026-01-01T00:00:00.000Z')`,
    );
    await db.run(
      `INSERT INTO audit_events (id, actor_user_id, actor_role, action, target_type, target_id, holding_entity_id, category, before_json, after_json, correlation_id, occurred_at)
       VALUES ('phase4-ops', NULL, NULL, 'operations.test', 'work_order', 'x', NULL, 'operations', NULL, NULL, 'c', '2026-01-01T00:00:00.000Z')`,
    );
    const afterAudit = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM audit_events");
    assert.equal(Number(afterAudit?.n), Number(beforeAudit?.n) + 2);
    const afterJournal = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM journal_entries");
    assert.equal(Number(afterJournal?.n ?? 0), Number(beforeJournal?.n ?? 0));
    assert.equal(await db.foreignKeysEnabled(), true);
    await app.close();
    await db.close();
  });

  it("AC-2 stores encrypted objects, rejects bad files, and accepts a substitute adapter", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const pdf = syntheticPdf("Sample receipt CAD 10.00");
    const uploaded = await uploadFile(app, cookie, seeded.entityA.id, "receipt.pdf", pdf);
    assert.equal(uploaded.status, 201);
    const vaultCount = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_documents");
    assert.equal(Number(vaultCount?.n ?? 0), 0);
    const stored = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [uploaded.body.storedFileId]);
    assert.ok(stored);
    const disk = join(process.env.SYS_VAULT_DIR!, String(stored!.object_key));
    assert.equal(existsSync(disk), true);
    const cipher = readFileSync(disk);
    assert.equal(cipher.subarray(0, 9).toString(), "SYSVAULT1");
    assert.equal(cipher.includes(Buffer.from("Sample receipt")), false);
    const key = Buffer.from(process.env.SYS_VAULT_ENCRYPTION_KEY!, "base64");
    const adapter = new LocalEncryptedStorageAdapter(process.env.SYS_VAULT_DIR!, { id: (await import("../../src/modules/vault/config.js")).keyIdFor(key), bytes: key }, []);
    const roundTrip = await adapter.get(String(stored!.object_key));
    assert.equal(Buffer.from(roundTrip).includes(Buffer.from("%PDF-")), true);
    cipher[cipher.length - 1] ^= 0xff;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(disk, cipher);
    await assert.rejects(() => adapter.get(String(stored!.object_key)));

    const empty = await uploadFile(app, cookie, seeded.entityA.id, "empty.pdf", Buffer.alloc(0));
    assert.equal(empty.status, 400);
    const svg = await uploadFile(app, cookie, seeded.entityA.id, "x.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"));
    assert.equal(svg.status, 400);
    const html = await uploadFile(app, cookie, seeded.entityA.id, "x.html", Buffer.from("<html><body>nope</body></html>"));
    assert.equal(html.status, 400);
    const zip = await uploadFile(app, cookie, seeded.entityA.id, "x.zip", Buffer.from("PK\u0003\u0004xxxx"));
    assert.equal(zip.status, 400);
    const exe = await uploadFile(app, cookie, seeded.entityA.id, "x.exe", Buffer.from("MZ executable"));
    assert.equal(exe.status, 400);
    const mismatch = await uploadFile(app, cookie, seeded.entityA.id, "photo.png", syntheticPng("HI"), { contentType: "application/pdf" });
    assert.equal(mismatch.status, 400);

    const previous = process.env.SYS_VAULT_ENCRYPTION_KEY;
    delete process.env.SYS_VAULT_ENCRYPTION_KEY;
    const config = await json(app, "GET", "/api/v1/documents/config", undefined, { cookie });
    assert.equal(config.body.storageAvailable, false);
    const blocked = await uploadFile(app, cookie, seeded.entityA.id, "later.pdf", pdf);
    assert.equal(blocked.status, 503);
    process.env.SYS_VAULT_ENCRYPTION_KEY = previous;

    const memory = new MemoryStorageAdapter();
    setStorageAdapterForTests(memory);
    const again = await uploadFile(app, cookie, seeded.entityA.id, "mem.pdf", syntheticPdf("Memory adapter file"));
    assert.equal(again.status, 201);
    setStorageAdapterForTests(null);

    const traversal = await app.inject({ method: "GET", url: `/vault/${stored!.object_key}`, headers: { cookie } });
    assert.notEqual(traversal.headers["content-type"]?.toString().includes("application/pdf"), true);
    assert.equal(String(traversal.body).includes("%PDF-"), false);
    assert.equal(String(traversal.body).includes("SYSVAULT1"), false);
    await app.close();
    await db.close();
  });

  it("AC-3 extracts candidates and never files documents before approval", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const uploaded = await uploadFile(app, cookie, seeded.entityA.id, "invoice.pdf", syntheticPdf("Invoice INV-100 CAD 25.00 Example Occupant Co"));
    assert.equal(uploaded.status, 201);
    const item = await waitForTriage(app, cookie, uploaded.body.id);
    assert.ok(["extracted", "manual", "failed"].includes(item.extractionState));
    const draft = await json(app, "PATCH", `/api/v1/triage/${item.id}`, { expectedVersion: item.version, draft: { title: "Corrected invoice" }, selectedCategory: "vendor_invoice" }, { cookie });
    assert.equal(draft.status, 200);
    const preview = await json(app, "POST", `/api/v1/triage/${item.id}/preview`, {
      expectedVersion: draft.body.version,
      title: "Corrected invoice",
      category: "vendor_invoice",
      action: { type: "file_only" },
    }, { cookie });
    assert.equal(preview.status, 200);
    const rejected = await json(app, "POST", `/api/v1/triage/${item.id}/reject`, { expectedVersion: draft.body.version, reason: "Not needed" }, { cookie });
    assert.equal(rejected.status, 200);
    const restored = await json(app, "POST", `/api/v1/triage/${item.id}/restore`, { expectedVersion: rejected.body.version }, { cookie });
    assert.equal(restored.status, 200);
    assert.equal(Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM vault_documents"))?.n ?? 0), 0);
    assert.equal(Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM expenses"))?.n ?? 0), 0);
    await app.close();
    await db.close();
  });

  it("AC-4 files approved documents with links and preserves version history", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const uploaded = await uploadFile(app, cookie, seeded.entityA.id, "lease.pdf", syntheticPdf("Lease agreement"));
    const item = await waitForTriage(app, cookie, uploaded.body.id);
    const cross = await json(app, "POST", `/api/v1/triage/${item.id}/approve`, {
      expectedVersion: item.version,
      title: "Lease",
      category: "lease",
      links: [{ targetType: "asset", targetId: seeded.assetA.id }, { targetType: "holding_entity", targetId: seeded.entityB.id }],
      action: { type: "file_only" },
    }, idemHeaders(cookie));
    assert.equal(cross.status, 400);
    const approved = await json(app, "POST", `/api/v1/triage/${item.id}/approve`, {
      expectedVersion: item.version,
      title: "Lease",
      category: "lease",
      links: [{ targetType: "asset", targetId: seeded.assetA.id }],
      action: { type: "file_only" },
    }, idemHeaders(cookie));
    assert.equal(approved.status, 200);
    const docId = approved.body.document.id;
    const other = await uploadFile(app, cookie, seeded.entityA.id, "note.pdf", syntheticPdf("Different filing"));
    const otherItem = await waitForTriage(app, cookie, other.body.id);
    const linked = await json(app, "POST", `/api/v1/triage/${otherItem.id}/approve`, {
      expectedVersion: otherItem.version,
      title: "Linked note",
      category: "other",
      links: [{ targetType: "asset", targetId: seeded.assetA.id }],
      action: { type: "link_existing_document", existingDocumentId: docId },
    }, idemHeaders(cookie));
    assert.equal(linked.status, 200);
    assert.equal(linked.body.document.id, docId);
    const asset = await json(app, "GET", `/api/v1/assets/${seeded.assetA.id}`, undefined, { cookie });
    assert.ok(asset.body.documents.some((doc: { id: string }) => doc.id === docId));
    const replacement = await json(app, "POST", `/api/v1/vault/documents/${docId}/versions`, {
      fileName: "lease-v2.pdf",
      contentBase64: b64(syntheticPdf("Lease amendment")),
    }, idemHeaders(cookie));
    assert.equal(replacement.status, 201);
    const replacementItem = await waitForTriage(app, cookie, replacement.body.id);
    const v2 = await json(app, "POST", `/api/v1/triage/${replacementItem.id}/approve`, {
      expectedVersion: replacementItem.version,
      title: "Lease",
      category: "lease",
      links: [{ targetType: "asset", targetId: seeded.assetA.id }],
      action: { type: "file_only" },
    }, idemHeaders(cookie));
    assert.equal(v2.status, 200);
    const dossier = await json(app, "GET", `/api/v1/vault/documents/${docId}`, undefined, { cookie });
    assert.equal(dossier.body.versions.length, 2);
    const archived = await json(app, "POST", `/api/v1/vault/documents/${docId}/archive`, { expectedVersion: dossier.body.version, reason: "Superseded packet" }, { cookie });
    assert.equal(archived.body.status, "archived");
    const restored = await json(app, "POST", `/api/v1/vault/documents/${docId}/restore`, { expectedVersion: archived.body.version, reason: "Needed again" }, { cookie });
    assert.equal(restored.body.status, "active");
    await app.close();
    await db.close();
  });

  it("AC-5 posts expenses and payments only through approval", async () => {
    const { app, db } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    await setupLedger(app, cookie, seeded.entityA.id);
    const agreement = await createActiveAgreement(app, cookie, seeded);
    const expenseAccount = await accountByCode(app, cookie, seeded.entityA.id, "5000");
    const receipt = await uploadFile(app, cookie, seeded.entityA.id, "receipt.pdf", syntheticPdf("Receipt CAD 40.00"));
    const receiptItem = await waitForTriage(app, cookie, receipt.body.id);
    const missingKey = await json(app, "POST", `/api/v1/triage/${receiptItem.id}/approve`, {
      expectedVersion: receiptItem.version,
      title: "Receipt",
      category: "receipt",
      action: { type: "file_only" },
    }, { cookie });
    assert.equal(missingKey.status, 400);
    const expenseApprove = await json(app, "POST", `/api/v1/triage/${receiptItem.id}/approve`, {
      expectedVersion: receiptItem.version,
      title: "Receipt",
      category: "receipt",
      reference: "R-40",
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
          reference: "R-40",
        },
      },
    }, idemHeaders(cookie));
    assert.equal(expenseApprove.status, 200, JSON.stringify(expenseApprove.body));
    const expenses = await db.all("SELECT * FROM expenses");
    assert.equal(expenses.length, 1);
    const entry = await db.get<Record<string, unknown>>("SELECT * FROM journal_entries WHERE id = ?", [expenseApprove.body.created.journalEntryId]);
    assert.equal(entry?.source_document_type, "vault_document");

    const cheque = await uploadFile(app, cookie, seeded.entityA.id, "cheque.pdf", syntheticPdf("Cheque CHK-77 CAD 100.00"));
    const chequeItem = await waitForTriage(app, cookie, cheque.body.id);
    const paymentApprove = await json(app, "POST", `/api/v1/triage/${chequeItem.id}/approve`, {
      expectedVersion: chequeItem.version,
      title: "Cheque",
      category: "cheque",
      reference: "CHK-77",
      links: [{ targetType: "agreement", targetId: agreement.id }],
      action: {
        type: "log_payment",
        payment: {
          partyId: seeded.party.id,
          agreementId: agreement.id,
          amountCents: 10000,
          paymentDate: "2026-01-16",
          method: "cheque",
          reference: "CHK-77",
        },
      },
    }, idemHeaders(cookie));
    assert.equal(paymentApprove.status, 200, JSON.stringify(paymentApprove.body));
    await app.close();
    await db.close();
  });

  it("AC-6 issues session-bound signed URLs with security headers", async () => {
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const seeded = await seedPortfolio(app, cookie);
    const uploaded = await uploadFile(app, cookie, seeded.entityA.id, "note.pdf", syntheticPdf("Preview text"));
    const item = await waitForTriage(app, cookie, uploaded.body.id);
    const approved = await json(app, "POST", `/api/v1/triage/${item.id}/approve`, {
      expectedVersion: item.version,
      title: "Note",
      category: "other",
      action: { type: "file_only" },
    }, idemHeaders(cookie));
    const versionId = approved.body.document.versions[0].id;
    const access = await json(app, "POST", `/api/v1/vault/documents/${approved.body.document.id}/versions/${versionId}/file-access`, { purpose: "preview" }, { cookie });
    assert.equal(access.status, 200);
    const ttl = Date.parse(access.body.expiresAt) - Date.now();
    assert.ok(ttl <= 300000);
    const file = await app.inject({ method: "GET", url: access.body.url, headers: { cookie } });
    assert.equal(file.statusCode, 200);
    assert.equal(file.headers["x-content-type-options"], "nosniff");
    assert.equal(file.headers["cache-control"], "private, no-store");
    assert.equal(file.headers["referrer-policy"], "no-referrer");
    const unauth = await app.inject({ method: "GET", url: access.body.url });
    assert.equal(unauth.statusCode, 401);
    const tampered = await app.inject({ method: "GET", url: `${access.body.url}x`, headers: { cookie } });
    assert.equal(tampered.statusCode, 403);
    await app.close();
  });

  it("AC-12 documents Phase 4 routes in OpenAPI 3.1", async () => {
    await SwaggerParser.validate(openApiYamlPath());
    const yaml = await (await import("yaml")).parse((await import("node:fs")).readFileSync(openApiYamlPath(), "utf8"));
    for (const path of ["/documents/config", "/triage", "/vault/documents", "/operations/work-orders", "/operations/alerts", "/document-files/{token}"]) {
      assert.ok(yaml.paths[path], path);
    }
    const { app } = await createTestApp();
    const { cookie } = await bootstrapAdmin(app);
    const unknown = await json(app, "POST", "/api/v1/operations/work-orders", { holdingEntityId: "x", assetId: "y", title: "T", extra: true }, { cookie });
    assert.equal(unknown.status, 400);
    await app.close();
  });
});
