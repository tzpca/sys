import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { badRequest, conflict, notFound } from "../../errors.js";
import { pageResult, type PageQuery } from "../../http.js";
import { newId } from "../../ids.js";
import { nowIso } from "../../clock.js";
import { assertEntityVisible, entityFilterSql } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { sensitivityFor } from "./config.js";
import { assertLinkAllowed, insertLink, type LinkInput } from "./links.js";
import { assertCategoryManageable, categoryVisibleTo, requireVaultView, requireVaultWrite } from "./rbac.js";
import { uploadTriage } from "./triage.js";

async function linkLabel(db: DbAdapter, targetType: string, targetId: string): Promise<string> {
  if (targetType === "holding_entity") {
    return (await db.get<{ legal_name: string }>("SELECT legal_name FROM holding_entities WHERE id = ?", [targetId]))?.legal_name ?? "Unavailable record";
  }
  if (targetType === "asset") {
    return (await db.get<{ name: string }>("SELECT name FROM assets WHERE id = ?", [targetId]))?.name ?? "Unavailable record";
  }
  if (targetType === "space") {
    const space = await db.get<{ code: string; name: string }>("SELECT code, name FROM spaces WHERE id = ?", [targetId]);
    return space ? `${space.code} ${space.name}` : "Unavailable record";
  }
  if (targetType === "party") {
    return (await db.get<{ display_name: string }>("SELECT display_name FROM parties WHERE id = ?", [targetId]))?.display_name ?? "Unavailable record";
  }
  if (targetType === "agreement") {
    return (await db.get<{ code: string }>("SELECT code FROM agreements WHERE id = ?", [targetId]))?.code ?? "Unavailable record";
  }
  if (targetType === "expense") {
    const expense = await db.get<{ expense_date: string; reference: string | null }>(
      "SELECT expense_date, reference FROM expenses WHERE id = ?",
      [targetId],
    );
    return expense ? `Expense · ${expense.expense_date} · ${expense.reference ?? "Expense"}` : "Unavailable record";
  }
  if (targetType === "payment") {
    const payment = await db.get<{ payment_date: string; reference: string | null }>(
      "SELECT payment_date, reference FROM payments WHERE id = ?",
      [targetId],
    );
    return payment ? (payment.reference ? `Payment · ${payment.reference}` : `Payment · ${payment.payment_date}`) : "Unavailable record";
  }
  if (targetType === "journal_entry") {
    return (await db.get<{ entry_number: string }>("SELECT entry_number FROM journal_entries WHERE id = ?", [targetId]))?.entry_number ?? "Unavailable record";
  }
  if (targetType === "work_order") {
    return (await db.get<{ number: string }>("SELECT number FROM work_orders WHERE id = ?", [targetId]))?.number ?? "Unavailable record";
  }
  if (targetType === "coi") {
    return (await db.get<{ policy_number: string }>("SELECT policy_number FROM cois WHERE id = ?", [targetId]))?.policy_number ?? "Unavailable record";
  }
  return "Unavailable record";
}

function mapDocument(row: Record<string, unknown>) {
  return {
    id: row.id,
    holdingEntityId: row.holding_entity_id,
    title: row.title,
    category: row.category,
    sensitivity: row.sensitivity,
    documentDate: row.document_date,
    reference: row.reference,
    metadata: parseJsonColumn(row.metadata_json),
    currentVersionNumber: Number(row.current_version_number),
    status: row.status,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    sourceTriageItemId: row.source_triage_item_id,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function loadDocument(db: DbAdapter, actor: AuthUser, id: string) {
  requireVaultView(actor);
  const row = await db.get<Record<string, unknown>>("SELECT * FROM vault_documents WHERE id = ?", [id]);
  if (!row) throw notFound();
  assertEntityVisible(actor, String(row.holding_entity_id));
  return row;
}

export async function listVaultDocuments(
  db: DbAdapter,
  actor: AuthUser,
  page: PageQuery,
  filters: {
    holdingEntityId?: string;
    assetId?: string;
    spaceId?: string;
    partyId?: string;
    agreementId?: string;
    category?: string;
    status?: string;
    year?: string;
    q?: string;
    targetType?: string;
    targetId?: string;
  },
) {
  requireVaultView(actor);
  const filter = entityFilterSql(actor, "d.holding_entity_id");
  const clauses = [filter.sql];
  const params: Array<string | number> = [...filter.params];
  const status = filters.status ?? "active";
  if (status !== "all") {
    clauses.push("d.status = ?");
    params.push(status);
  }
  if (filters.holdingEntityId) {
    assertEntityVisible(actor, filters.holdingEntityId);
    clauses.push("d.holding_entity_id = ?");
    params.push(filters.holdingEntityId);
  }
  if (filters.category) {
    clauses.push("d.category = ?");
    params.push(filters.category);
  }
  if (filters.year) {
    clauses.push("substr(COALESCE(d.document_date, d.approved_at), 1, 4) = ?");
    params.push(filters.year);
  }
  if (filters.q) {
    clauses.push("(LOWER(d.title) LIKE ? OR LOWER(COALESCE(d.reference, '')) LIKE ? OR LOWER(COALESCE(d.metadata_json, '')) LIKE ?)");
    const like = `%${filters.q.toLowerCase()}%`;
    params.push(like, like, like);
  }
  const linkFilters: Array<[string, string | undefined]> = [
    ["asset", filters.assetId],
    ["space", filters.spaceId],
    ["party", filters.partyId],
    ["agreement", filters.agreementId],
    [filters.targetType ?? "", filters.targetId],
  ];
  for (const [type, id] of linkFilters) {
    if (type && id) {
      clauses.push(`EXISTS (SELECT 1 FROM document_links l WHERE l.vault_document_id = d.id AND l.removed_at IS NULL AND l.target_type = ? AND l.target_id = ?)`);
      params.push(type, id);
    }
  }
  const where = clauses.join(" AND ");
  const total = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM vault_documents d WHERE ${where}`, params);
  const rows = await db.all<Record<string, unknown>>(
    `SELECT d.* FROM vault_documents d WHERE ${where} ORDER BY d.approved_at DESC LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return pageResult(rows.map(mapDocument), Number(total?.n ?? 0), page);
}

export async function getVaultDocument(db: DbAdapter, actor: AuthUser, id: string) {
  const row = await loadDocument(db, actor, id);
  const versions = await db.all<Record<string, unknown>>(
    `SELECT v.*, f.original_filename, f.content_type, f.byte_size, f.sha256
     FROM vault_document_versions v JOIN stored_files f ON f.id = v.stored_file_id
     WHERE v.vault_document_id = ? ORDER BY v.version_number`,
    [id],
  );
  const links = await db.all<Record<string, unknown>>(
    "SELECT * FROM document_links WHERE vault_document_id = ? ORDER BY created_at",
    [id],
  );
  const archive = await db.all<Record<string, unknown>>(
    "SELECT * FROM document_archive_events WHERE vault_document_id = ? ORDER BY created_at",
    [id],
  );
  return {
    ...mapDocument(row),
    versions: versions.map((version) => ({
      id: version.id,
      versionNumber: Number(version.version_number),
      storedFileId: version.stored_file_id,
      fileName: version.original_filename,
      contentType: version.content_type,
      byteSize: version.byte_size,
      sha256: version.sha256,
      approvedAt: version.approved_at,
      reason: version.reason,
    })),
    links: await Promise.all(links.map(async (link) => ({
      id: link.id,
      targetType: link.target_type,
      targetId: link.target_id,
      label: await linkLabel(db, String(link.target_type), String(link.target_id)),
      createdAt: link.created_at,
      removedAt: link.removed_at,
      removeReason: link.remove_reason,
    }))),
    archiveEvents: archive.map((event) => ({
      id: event.id,
      action: event.action,
      reason: event.reason,
      createdAt: event.created_at,
    })),
  };
}

export async function patchVaultDocument(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: {
    expectedVersion: number;
    title?: string;
    category?: string;
    documentDate?: string | null;
    reference?: string | null;
    metadata?: Record<string, unknown>;
    addLinks?: LinkInput[];
    removeLinks?: Array<LinkInput & { reason: string }>;
  },
  correlationId: string,
) {
  requireVaultWrite(actor);
  const row = await loadDocument(db, actor, id);
  assertCategoryManageable(actor, String(row.category), actor.id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This document was changed by someone else.", "stale_version");
  if (input.category) {
    assertCategoryManageable(actor, input.category, actor.id);
  }
  const now = nowIso();
  await db.run(
    `UPDATE vault_documents SET title = COALESCE(?, title), category = COALESCE(?, category),
       sensitivity = ?, document_date = COALESCE(?, document_date), reference = COALESCE(?, reference),
       metadata_json = COALESCE(?, metadata_json), version = version + 1, updated_at = ? WHERE id = ?`,
    [
      input.title ?? null,
      input.category ?? null,
      sensitivityFor(input.category ?? String(row.category)),
      input.documentDate === undefined ? null : input.documentDate,
      input.reference === undefined ? null : input.reference,
      input.metadata ? stringifyJson(input.metadata) : null,
      now,
      id,
    ],
  );
  const assetLink = (input.addLinks ?? []).find((link) => link.targetType === "asset");
  for (const link of input.addLinks ?? []) {
    await assertLinkAllowed(db, actor, String(row.holding_entity_id), link, assetLink?.targetId);
    await insertLink(db, actor, id, String(row.holding_entity_id), link, now, newId);
  }
  for (const link of input.removeLinks ?? []) {
    if (!link.reason?.trim()) throw badRequest("A reason is required to remove a link");
    await db.run(
      `UPDATE document_links SET removed_at = ?, removed_by = ?, remove_reason = ?
       WHERE vault_document_id = ? AND target_type = ? AND target_id = ? AND removed_at IS NULL`,
      [now, actor.id, link.reason.trim(), id, link.targetType, link.targetId],
    );
  }
  await writeAudit(db, {
    actor, action: "document.vault.update", targetType: "vault_document", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "document",
    before: { title: row.title, category: row.category, version: row.version },
    after: { title: input.title ?? row.title, category: input.category ?? row.category },
    correlationId,
  });
  return getVaultDocument(db, actor, id);
}

export async function uploadReplacement(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { fileName: string; contentBase64: string; contentType?: string },
  correlationId: string,
) {
  requireVaultWrite(actor);
  const row = await loadDocument(db, actor, id);
  assertCategoryManageable(actor, String(row.category), actor.id);
  return uploadTriage(db, actor, {
    holdingEntityId: String(row.holding_entity_id),
    fileName: input.fileName,
    contentBase64: input.contentBase64,
    contentType: input.contentType,
    category: String(row.category),
    replacementForDocumentId: id,
  }, correlationId);
}

export async function archiveDocument(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: { expectedVersion: number; reason: string },
  correlationId: string,
  restore = false,
) {
  requireVaultWrite(actor);
  if (!input.reason?.trim()) throw badRequest("A reason is required");
  const row = await loadDocument(db, actor, id);
  assertCategoryManageable(actor, String(row.category), actor.id);
  if (Number(row.version) !== input.expectedVersion) throw conflict("This document was changed by someone else.", "stale_version");
  const next = restore ? "active" : "archived";
  if (row.status === next) throw conflict(restore ? "Document is already active" : "Document is already archived");
  const now = nowIso();
  await db.run("UPDATE vault_documents SET status = ?, version = version + 1, updated_at = ? WHERE id = ?", [next, now, id]);
  await db.run(
    "INSERT INTO document_archive_events (id, vault_document_id, action, reason, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [newId(), id, restore ? "restore" : "archive", input.reason.trim(), actor.id, now],
  );
  await writeAudit(db, {
    actor, action: restore ? "document.vault.restore" : "document.vault.archive", targetType: "vault_document", targetId: id,
    holdingEntityId: String(row.holding_entity_id), category: "document",
    before: { status: row.status }, after: { status: next, reason: input.reason.trim() }, correlationId,
  });
  return getVaultDocument(db, actor, id);
}

export async function documentsForTarget(
  db: DbAdapter,
  actor: AuthUser,
  targetType: string,
  targetId: string,
) {
  if (actor.role === "partner_portal" || actor.role === "occupant_portal") {
    return { documents: [], pendingTriageCount: 0 };
  }
  try {
    requireVaultView(actor);
  } catch {
    return { documents: [], pendingTriageCount: 0 };
  }
  const docs = await listVaultDocuments(db, actor, { limit: 50, offset: 0 }, { targetType, targetId, status: "active" });
  let pending = 0;
  if (actor.role !== "viewer") {
    const filter = entityFilterSql(actor, "holding_entity_id");
    const rows = await db.all<Record<string, unknown>>(
      `SELECT suggested_target_json, selected_category, detected_category, uploaded_by, holding_entity_id
       FROM triage_items WHERE review_state = 'awaiting_review' AND ${filter.sql}`,
      filter.params,
    );
    pending = rows.filter((row) => {
      if (!categoryVisibleTo(actor, (row.selected_category ?? row.detected_category) as string | null, row.uploaded_by as string | null)) {
        return false;
      }
      const target = parseJsonColumn(row.suggested_target_json) as { targetType?: string; targetId?: string } | null;
      return target?.targetType === targetType && target?.targetId === targetId;
    }).length;
  }
  return { documents: docs.items, pendingTriageCount: pending };
}

export async function predecessorDocuments(
  db: DbAdapter,
  actor: AuthUser,
  spaceId: string,
) {
  const predecessors = await db.all<{ predecessor_space_id: string; code: string }>(
    `SELECT l.predecessor_space_id, s.code FROM space_lineage l
     JOIN spaces s ON s.id = l.predecessor_space_id
     WHERE l.successor_space_id = ?`,
    [spaceId],
  );
  const items = [];
  for (const pred of predecessors) {
    const docs = await listVaultDocuments(db, actor, { limit: 50, offset: 0 }, { spaceId: pred.predecessor_space_id, status: "all" });
    for (const doc of docs.items) {
      items.push({ ...doc, historicalLabel: `From previous Space ${pred.code}` });
    }
  }
  return items;
}
