import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MAX_DOCUMENT_BYTES } from "../../src/domain/documents.js";
import { createStorageAdapter } from "../../src/storage/index.js";
import { LocalFilesystemStorageAdapter } from "../../src/storage/local.js";
import type { StorageAdapter } from "../../src/storage/adapter.js";
import { createTestApp, json, seedMinimal } from "./helpers.js";
import { textUpload, uploadDocument } from "./phase4-helpers.js";

class MemoryStorageAdapter implements StorageAdapter {
  readonly blobs = new Map<string, Uint8Array>();
  put(key: string, bytes: Uint8Array): void {
    this.blobs.set(key, bytes);
  }
  get(key: string): Uint8Array | null {
    return this.blobs.get(key) ?? null;
  }
  delete(key: string): void {
    this.blobs.delete(key);
  }
  exists(key: string): boolean {
    return this.blobs.has(key);
  }
}

describe("Phase 4 AC-2 storage adapter and document vault", () => {
  it("stores, retrieves, and deletes blobs under opaque keys with no path traversal", () => {
    const root = mkdtempSync(join(tmpdir(), "sys-store-"));
    const adapter = new LocalFilesystemStorageAdapter(root);
    const key = "2026/12/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.txt";
    adapter.put(key, Buffer.from("vault-bytes"), "text/plain");
    assert.equal(adapter.exists(key), true);
    assert.equal(Buffer.from(adapter.get(key) ?? []).toString("utf8"), "vault-bytes");
    assert.throws(() => adapter.resolveKey("../etc/passwd"));
    assert.throws(() => adapter.resolveKey("2026/12/../../secret.txt"));
    adapter.delete(key);
    assert.equal(adapter.exists(key), false);
    assert.throws(() => createStorageAdapter({ SYS_STORAGE_DRIVER: "s3" }));
  });

  it("uploads, searches, previews, downloads, and attaches documents across all target types", async () => {
    const { app, db } = await createTestApp();
    try {
      const { entity, property, space, tenant } = await seedMinimal(app);
      const lease = (
        await json(app, "POST", "/api/v1/leases", {
          tenantId: tenant.id,
          spaceIds: [space.id],
          leaseType: "fixed",
          monthlyRentCents: 125000,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        })
      ).body;
      const payment = (
        await json(app, "POST", "/api/v1/payments", {
          leaseId: lease.id,
          expectedAmountCents: 125000,
          receivedAmountCents: 0,
          dueDate: "2026-02-01",
          method: "cheque",
          status: "expected",
        })
      ).body;
      const expense = (
        await json(app, "POST", "/api/v1/expenses", {
          scopeType: "property",
          scopeId: property.id,
          category: "utilities",
          classification: "operating",
          frequency: "one_off",
          amountCents: 18000,
          incurredDate: "2026-02-12",
        })
      ).body;

      const invalidCategory = await uploadDocument(app, textUpload({ category: "photo" }));
      assert.equal(invalidCategory.status, 400);
      const invalidMime = await uploadDocument(app, textUpload({ mimeType: "application/zip" }));
      assert.equal(invalidMime.status, 415);
      const tooBig = await uploadDocument(
        app,
        textUpload({ contentBase64: Buffer.alloc(MAX_DOCUMENT_BYTES + 1, 1).toString("base64") }),
      );
      assert.equal(tooBig.status, 413);

      const created = await uploadDocument(
        app,
        textUpload({
          category: "cheque",
          title: "Harbor cheque",
          notes: "February rent cheque",
          fileName: "harbor-cheque.txt",
          text: "Payer: Example Logistics Inc",
          attachments: [{ targetType: "lease", targetId: lease.id }],
        }),
      );
      assert.equal(created.status, 201);
      assert.equal(created.body.category, "cheque");
      assert.equal(created.body.attachments.length, 1);
      assert.equal("storageKey" in created.body, false);

      const listed = await json(app, "GET", "/api/v1/documents?q=harbor&category=cheque");
      assert.equal(listed.status, 200);
      assert.equal(listed.body.length, 1);

      const preview = await app.inject({ method: "GET", url: `/api/v1/documents/${created.body.id}/content` });
      assert.equal(preview.statusCode, 200);
      assert.equal(preview.headers["x-content-type-options"], "nosniff");
      assert.match(String(preview.headers["content-disposition"]), /^inline;/);
      assert.equal(preview.body, "Payer: Example Logistics Inc");

      const download = await app.inject({ method: "GET", url: `/api/v1/documents/${created.body.id}/content?download=1` });
      assert.equal(download.statusCode, 200);
      assert.match(String(download.headers["content-disposition"]), /^attachment;/);
      assert.match(String(download.headers["content-disposition"]), /harbor-cheque\.txt/);

      const targets = [
        ["entity", entity.id],
        ["property", property.id],
        ["space", space.id],
        ["lease", lease.id],
        ["payment", payment.id],
        ["expense", expense.id],
      ] as const;
      for (const [targetType, targetId] of targets) {
        const linked = await json(app, "POST", `/api/v1/documents/${created.body.id}/links`, { targetType, targetId });
        assert.ok(linked.status === 200 || linked.status === 201);
        const again = await json(app, "POST", `/api/v1/documents/${created.body.id}/links`, { targetType, targetId });
        assert.equal(again.status, 200);
        assert.equal(again.body.id, linked.body.id);
      }
      const detail = await json(app, "GET", `/api/v1/documents/${created.body.id}`);
      assert.equal(detail.body.attachments.length, 6);
      const filtered = await json(app, "GET", `/api/v1/documents?targetType=property&targetId=${property.id}`);
      assert.equal(filtered.body.length, 1);
      const detach = await json(app, "DELETE", `/api/v1/documents/${created.body.id}/links/${detail.body.attachments[0].id}`);
      assert.equal(detach.status, 204);
      const missingTarget = await json(app, "POST", `/api/v1/documents/${created.body.id}/links`, {
        targetType: "lease",
        targetId: "missing-lease",
      });
      assert.equal(missingTarget.status, 404);
    } finally {
      await app.close();
      db.close();
    }
  });

  it("swaps a mock StorageAdapter through dependency injection", async () => {
    const storage = new MemoryStorageAdapter();
    const { app, db } = await createTestApp({ storage });
    try {
      const created = await uploadDocument(app, textUpload({ text: "memory blob", title: "Memory doc" }));
      assert.equal(created.status, 201);
      assert.equal(storage.blobs.size, 1);
      const preview = await app.inject({ method: "GET", url: `/api/v1/documents/${created.body.id}/content` });
      assert.equal(preview.body, "memory blob");
    } finally {
      await app.close();
      db.close();
    }
  });
});
