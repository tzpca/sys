import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { apiError, badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { isDocumentCategory, loadVaultConfig, sensitivityFor } from "./config.js";
import { findExactFileDuplicates } from "./duplicates.js";
import { enqueueExtraction } from "./extraction.js";
import { assertCategoryManageable, categoryVisibleTo, requireTriageAccess, requireTriageWrite } from "./rbac.js";
import { getStorageAdapter, newObjectKey, storageIsAvailable } from "./storage.js";
import { validateUpload } from "./validate-upload.js";

function mapTriage(row: Record<string, unknown>, extras: Record<string, unknown> = {}) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    storedFileId: row.stored_file_id,
    uploadedBy: row.uploaded_by,
    detectedCategory: row.detected_category,
    selectedCategory: row.selected_category,
    sensitivity: row.sensitivity,
    extractionState: row.extraction_state,
    reviewState: row.review_state,
    draft: parseJsonColumn(row.draft_json),
    suggestedLinks: parseJsonColumn(row.suggested_links_json) ?? [],
    suggestedTarget: parseJsonColumn(row.suggested_target_json),
    rejectionReason: row.rejection_reason,
    vaultDocumentId: row.vault_document_id,
    replacementForDocumentId: row.replacement_for_document_id,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extras,
  };
}

async function loadVisibleTriage(db: DbAdapter, actor: AuthUser, id: string) {
  requireTriageAccess(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  const category = (row.selected_category ?? row.detected_category) as string | null;
  if (!categoryVisibleTo(actor, category, row.uploaded_by as string | null)) throw notFound();
  return row;
}

export async function listTriage(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: { reviewState?: string; holdingEntityId?: string; category?: string },
) {
  requireTriageAccess(actor);
  const filter = entityFilterSql(actor, "holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  const reviewState = filters.reviewState ?? "awaiting_review";
  clauses.push("review_state = ?");
  params.push(reviewState);
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.category) {
    clauses.push("(selected_category = ? OR detected_category = ?)");
    params.push(filters.category, filters.category);
  }
  const rows = await db.all<Record<string, unknown>>(
    `SELECT * FROM triage_items WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC`,
    params,
  );
  const visible = rows.filter((row) =>
    categoryVisibleTo(actor, (row.selected_category ?? row.detected_category) as string | null, row.uploaded_by as string | null),
  );
  const slice = visible.slice(page.offset, page.offset + page.limit);
  const items = [];
  for (const row of slice) {
    const file = await db.get<Record<string, unknown>>("SELECT original_filename, content_type, byte_size, sha256 FROM stored_files WHERE id = ?", [row.stored_file_id]);
    const duplicates = file
      ? await findExactFileDuplicates(db, actor, String(row.holding_entity_id), String(file.sha256), String(row.id))
      : [];
    items.push(mapTriage(row, {
      fileName: file?.original_filename,
      contentType: file?.content_type,
      byteSize: file?.byte_size,
      duplicates,
    }));
  }
  return pageResult(items, visible.length, page);
}

export async function getTriage(db: DbAdapter, actor: AuthUser, id: string) {
  const row = await loadVisibleTriage(db, actor, id);
  const file = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [row.stored_file_id]);
  const attempts = await db.all<Record<string, unknown>>(
    "SELECT id, attempt_number, adapter_name, adapter_version, state, result_json, error_code, error_message, started_at, finished_at FROM extraction_attempts WHERE triage_item_id = ? ORDER BY attempt_number",
    [id],
  );
  const latest = attempts.at(-1);
  const duplicates = file
    ? await findExactFileDuplicates(db, actor, String(row.holding_entity_id), String(file.sha256), id)
    : [];
  return mapTriage(row, {
    fileName: file?.original_filename,
    contentType: file?.content_type,
    byteSize: file?.byte_size,
    sha256: file?.sha256,
    duplicates,
    extraction: latest
      ? {
          attemptNumber: latest.attempt_number,
          state: latest.state,
          result: parseJsonColumn(latest.result_json),
          errorCode: latest.error_code,
          errorMessage: latest.error_message,
        }
      : null,
    attempts: attempts.map((attempt) => ({
      attemptNumber: attempt.attempt_number,
      state: attempt.state,
      errorCode: attempt.error_code,
      errorMessage: attempt.error_message,
    })),
  });
}

export async function uploadTriage(
  db: DbAdapter,
  actor: AuthUser,
  input: {
    holdingEntityId: string;
    fileName: string;
    contentBase64: string;
    contentType?: string;
    category?: string;
    suggestedTarget?: { targetType: string; targetId: string; label?: string };
    replacementForDocumentId?: string;
  },
  correlationId: string,
) {
  requireTriageWrite(actor);
  if (!storageIsAvailable()) throw apiError(503, "storage_unavailable", "Document storage is unavailable");
  assertEntityVisible(actor, input.holdingEntityId);
  const entity = await db.get("SELECT id FROM holding_entities WHERE id = ?", [input.holdingEntityId]);
  if (!entity) throw notFound();
  if (input.category) {
    if (!isDocumentCategory(input.category)) throw badRequest("Unknown category");
    assertCategoryManageable(actor, input.category, actor.id);
  } else if (actor.role === "accountant_bookkeeper") {
    // uncategorized accountant uploads stay visible to that accountant
  }
  if (input.replacementForDocumentId) {
    const doc = await db.get<Record<string, unknown>>("SELECT * FROM vault_documents WHERE id = ?", [input.replacementForDocumentId]);
    if (!doc) throw notFound();
    if (String(doc.holding_entity_id) !== input.holdingEntityId) throw badRequest("Replacement must stay in the same Holding Entity");
    assertCategoryManageable(actor, String(doc.category), actor.id);
  }
  const validated = await validateUpload({
    fileName: input.fileName,
    contentBase64: input.contentBase64,
    declaredType: input.contentType,
  });
  const objectKey = newObjectKey();
  const stored = await getStorageAdapter().put(objectKey, validated.bytes);
  const fileId = newId();
  const itemId = newId();
  const now = nowIso();
  try {
    await db.run(
      `INSERT INTO stored_files (
        id, holding_entity_id, storage_adapter, object_key, original_filename, content_type, byte_size, sha256,
        encryption_alg, encryption_key_id, page_count, width_px, height_px, uploaded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AES-256-GCM', ?, ?, ?, ?, ?, ?)`,
      [
        fileId, input.holdingEntityId, getStorageAdapter().name, objectKey, validated.fileName, validated.contentType,
        stored.byteSize, stored.sha256, stored.keyId, validated.pageCount, validated.width, validated.height, actor.id, now,
      ],
    );
    const category = input.category ?? null;
    await db.run(
      `INSERT INTO triage_items (
        id, holding_entity_id, stored_file_id, uploaded_by, detected_category, selected_category, sensitivity,
        extraction_state, review_state, draft_json, suggested_links_json, rejection_reason, vault_document_id,
        replacement_for_document_id, suggested_target_json, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, ?, ?, 'queued', 'awaiting_review', NULL, NULL, NULL, NULL, ?, ?, 1, ?, ?)`,
      [
        itemId, input.holdingEntityId, fileId, actor.id, category, sensitivityFor(category),
        input.replacementForDocumentId ?? null, stringifyJson(input.suggestedTarget ?? null), now, now,
      ],
    );
    await writeAudit(db, {
      actor,
      action: "document.triage.upload",
      targetType: "triage_item",
      targetId: itemId,
      holdingEntityId: input.holdingEntityId,
      category: "document",
      after: { fileName: validated.fileName, category, replacementForDocumentId: input.replacementForDocumentId ?? null },
      correlationId,
    });
  } catch (error) {
    const referenced = await db.get("SELECT id FROM stored_files WHERE object_key = ?", [objectKey]);
    if (!referenced) {
      await getStorageAdapter().delete(objectKey);
    }
    throw error;
  }
  await enqueueExtraction(db, itemId);
  const duplicates = await findExactFileDuplicates(db, actor, input.holdingEntityId, stored.sha256, itemId);
  return { ...(await getTriage(db, actor, itemId)), duplicates };
}

export async function patchTriage(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; draft?: unknown; selectedCategory?: string; markManual?: boolean },
  correlationId: string,
) {
  requireTriageWrite(actor);
  const row = await loadVisibleTriage(db, actor, id);
  if (row.review_state !== "awaiting_review") throw conflict("This file is no longer awaiting review", "already_reviewed");
  if (Number(row.version) !== input.expectedVersion) throw conflict("This file was changed by someone else.", "stale_version");
  const currentCategory = (row.selected_category ?? row.detected_category) as string | null;
  if (input.selectedCategory) {
    if (!isDocumentCategory(input.selectedCategory)) throw badRequest("Unknown category");
    assertCategoryManageable(actor, currentCategory, row.uploaded_by as string | null);
    assertCategoryManageable(actor, input.selectedCategory, actor.id);
  }
  const nextCategory = input.selectedCategory ?? currentCategory;
  await db.run(
    `UPDATE triage_items SET draft_json = COALESCE(?, draft_json), selected_category = COALESCE(?, selected_category),
       sensitivity = ?, extraction_state = CASE WHEN ? = 1 THEN 'manual' ELSE extraction_state END,
       version = version + 1, updated_at = ? WHERE id = ?`,
    [
      input.draft === undefined ? null : stringifyJson(input.draft),
      input.selectedCategory ?? null,
      sensitivityFor(nextCategory),
      input.markManual ? 1 : 0,
      nowIso(),
      id,
    ],
  );
  await writeAudit(db, {
    actor,
    action: "document.triage.draft",
    targetType: "triage_item",
    targetId: id,
    holdingEntityId: String(row.holding_entity_id),
    category: "document",
    before: { version: row.version, selectedCategory: row.selected_category },
    after: { selectedCategory: nextCategory, markManual: Boolean(input.markManual) },
    correlationId,
  });
  return getTriage(db, actor, id);
}

export async function retryExtraction(db: DbAdapter, actor: AuthUser, id: string, correlationId: string) {
  requireTriageWrite(actor);
  const row = await loadVisibleTriage(db, actor, id);
  if (row.review_state !== "awaiting_review") throw conflict("This file is no longer awaiting review", "already_reviewed");
  await enqueueExtraction(db, id);
  await writeAudit(db, {
    actor,
    action: "document.triage.extract",
    targetType: "triage_item",
    targetId: id,
    holdingEntityId: String(row.holding_entity_id),
    category: "document",
    after: { retry: true },
    correlationId,
  });
  return getTriage(db, actor, id);
}

export async function rejectTriage(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; reason: string },
  correlationId: string,
) {
  requireTriageWrite(actor);
  if (!input.reason?.trim()) throw badRequest("A rejection reason is required");
  const row = await loadVisibleTriage(db, actor, id);
  if (row.review_state !== "awaiting_review") throw conflict("This file is no longer awaiting review", "already_reviewed");
  if (Number(row.version) !== input.expectedVersion) throw conflict("This file was changed by someone else.", "stale_version");
  await db.run(
    `UPDATE triage_items SET review_state = 'rejected', rejection_reason = ?, version = version + 1, updated_at = ? WHERE id = ?`,
    [input.reason.trim(), nowIso(), id],
  );
  await writeAudit(db, {
    actor,
    action: "document.triage.reject",
    targetType: "triage_item",
    targetId: id,
    holdingEntityId: String(row.holding_entity_id),
    category: "document",
    after: { reason: input.reason.trim() },
    correlationId,
  });
  return getTriage(db, actor, id);
}

export async function restoreTriage(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number },
  correlationId: string,
) {
  requireTriageWrite(actor);
  const row = await loadVisibleTriage(db, actor, id);
  if (row.review_state !== "rejected") throw conflict("Only rejected files can be restored", "already_reviewed");
  if (Number(row.version) !== input.expectedVersion) throw conflict("This file was changed by someone else.", "stale_version");
  await db.run(
    `UPDATE triage_items SET review_state = 'awaiting_review', rejection_reason = NULL, version = version + 1, updated_at = ? WHERE id = ?`,
    [nowIso(), id],
  );
  await writeAudit(db, {
    actor,
    action: "document.triage.restore",
    targetType: "triage_item",
    targetId: id,
    holdingEntityId: String(row.holding_entity_id),
    category: "document",
    after: { restored: true },
    correlationId,
  });
  return getTriage(db, actor, id);
}

export async function documentsConfig() {
  const config = loadVaultConfig();
  const { getOcrAdapter } = await import("./ocr-factory.js");
  const ocr = await getOcrAdapter().available();
  return {
    acceptedContentTypes: ["application/pdf", "image/png", "image/jpeg", "image/webp"],
    maxUploadBytes: config.maxUploadBytes,
    maxImageDimension: 10000,
    maxPdfPages: 50,
    categories: [
      "cheque", "receipt", "vendor_invoice", "bank_statement", "lease", "coi",
      "inspection_maintenance", "correspondence", "other",
    ],
    storageAvailable: storageIsAvailable(),
    ocrAvailable: ocr.ok,
    ocrAdapter: getOcrAdapter().name,
  };
}

export { loadVisibleTriage, mapTriage };
