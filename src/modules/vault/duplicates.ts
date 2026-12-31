import type { DbAdapter } from "../../db/adapter.js";
import type { AuthUser } from "../auth/types.js";
import { categoryVisibleTo, canViewTriage } from "./rbac.js";

export interface DuplicateHit {
  kind: "exact_file" | "exact_financial" | "suspected_financial";
  triageItemId?: string;
  vaultDocumentId?: string;
  expenseId?: string;
  paymentId?: string;
  title: string;
}

export interface FinancialDuplicateQuery {
  partyId?: string | null;
  amountCents?: number | null;
  currency?: string | null;
  reference?: string | null;
}

export async function findExactFileDuplicates(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  sha256: string,
  excludeTriageId?: string,
): Promise<DuplicateHit[]> {
  const hits: DuplicateHit[] = [];
  const files = await db.all<Record<string, unknown>>(
    "SELECT id FROM stored_files WHERE holding_entity_id = ? AND sha256 = ?",
    [holdingEntityId, sha256],
  );
  for (const file of files) {
    const triage = await db.all<Record<string, unknown>>(
      "SELECT id, selected_category, detected_category, uploaded_by, review_state, vault_document_id FROM triage_items WHERE stored_file_id = ?",
      [file.id],
    );
    for (const item of triage) {
      if (excludeTriageId && item.id === excludeTriageId) continue;
      if (!canViewTriage(actor.role)) continue;
      const category = (item.selected_category ?? item.detected_category) as string | null;
      if (!categoryVisibleTo(actor, category, item.uploaded_by as string | null)) continue;
      const vaultDocumentId = item.vault_document_id ? String(item.vault_document_id) : undefined;
      let title = "Existing uploaded file";
      if (vaultDocumentId) {
        const doc = await db.get<{ title: string }>("SELECT title FROM vault_documents WHERE id = ?", [vaultDocumentId]);
        if (doc?.title) title = String(doc.title);
      }
      hits.push({
        kind: "exact_file",
        triageItemId: String(item.id),
        vaultDocumentId,
        title,
      });
    }
    const versions = await db.all<Record<string, unknown>>(
      `SELECT v.id, d.id AS document_id, d.title, d.category
       FROM vault_document_versions v JOIN vault_documents d ON d.id = v.vault_document_id
       WHERE v.stored_file_id = ?`,
      [file.id],
    );
    for (const version of versions) {
      const vaultDocumentId = String(version.document_id);
      if (hits.some((hit) => hit.vaultDocumentId === vaultDocumentId)) continue;
      hits.push({
        kind: "exact_file",
        vaultDocumentId,
        title: String(version.title),
      });
    }
  }
  return hits;
}

export async function findExactFinancialDuplicates(
  db: DbAdapter,
  holdingEntityId: string,
  input: FinancialDuplicateQuery,
): Promise<DuplicateHit[]> {
  if (!input.amountCents || !input.reference || !input.partyId || !input.currency) return [];
  const hits: DuplicateHit[] = [];
  const expenses = await db.all<Record<string, unknown>>(
    `SELECT id, reference FROM expenses
     WHERE holding_entity_id = ? AND amount_cents = ? AND currency = ?
       AND LOWER(COALESCE(reference, '')) = ? AND vendor_party_id = ?`,
    [holdingEntityId, input.amountCents, input.currency, input.reference.toLowerCase(), input.partyId],
  );
  for (const row of expenses) {
    hits.push({ kind: "exact_financial", expenseId: String(row.id), title: String(row.reference ?? "Expense") });
  }
  const payments = await db.all<Record<string, unknown>>(
    `SELECT id, reference FROM payments
     WHERE holding_entity_id = ? AND amount_cents = ? AND currency = ?
       AND LOWER(COALESCE(reference, '')) = ? AND party_id = ?`,
    [holdingEntityId, input.amountCents, input.currency, input.reference.toLowerCase(), input.partyId],
  );
  for (const row of payments) {
    hits.push({ kind: "exact_financial", paymentId: String(row.id), title: String(row.reference ?? "Payment") });
  }
  const docs = await db.all<Record<string, unknown>>(
    `SELECT d.id, d.title, d.metadata_json FROM vault_documents d
     WHERE d.holding_entity_id = ? AND LOWER(COALESCE(d.reference, '')) = ? AND d.sensitivity = 'financial'
       AND EXISTS (
         SELECT 1 FROM document_links l
         WHERE l.vault_document_id = d.id AND l.removed_at IS NULL AND l.target_type = 'party' AND l.target_id = ?
       )`,
    [holdingEntityId, input.reference.toLowerCase(), input.partyId],
  );
  for (const row of docs) {
    const metadata = typeof row.metadata_json === "string" ? JSON.parse(String(row.metadata_json || "{}")) as Record<string, unknown> : {};
    if (Number(metadata.amountCents) === input.amountCents && String(metadata.currency ?? input.currency) === input.currency) {
      hits.push({ kind: "exact_financial", vaultDocumentId: String(row.id), title: String(row.title) });
    }
  }
  return hits;
}

export async function findSuspectedFinancialDuplicates(
  db: DbAdapter,
  holdingEntityId: string,
  input: FinancialDuplicateQuery,
): Promise<DuplicateHit[]> {
  if (!input.reference) return [];
  const exact = await findExactFinancialDuplicates(db, holdingEntityId, input);
  const exactKeys = new Set(exact.map((hit) => `${hit.expenseId ?? ""}:${hit.paymentId ?? ""}:${hit.vaultDocumentId ?? ""}`));
  const hits: DuplicateHit[] = [...exact];
  const expenses = await db.all<Record<string, unknown>>(
    `SELECT id, reference, amount_cents, currency, vendor_party_id FROM expenses
     WHERE holding_entity_id = ? AND LOWER(COALESCE(reference, '')) = ?`,
    [holdingEntityId, input.reference.toLowerCase()],
  );
  for (const row of expenses) {
    const key = `${row.id}::`;
    if (exactKeys.has(key)) continue;
    hits.push({ kind: "suspected_financial", expenseId: String(row.id), title: String(row.reference ?? "Expense") });
  }
  const payments = await db.all<Record<string, unknown>>(
    `SELECT id, reference FROM payments
     WHERE holding_entity_id = ? AND LOWER(COALESCE(reference, '')) = ?`,
    [holdingEntityId, input.reference.toLowerCase()],
  );
  for (const row of payments) {
    const key = `:${row.id}:`;
    if (exactKeys.has(key)) continue;
    hits.push({ kind: "suspected_financial", paymentId: String(row.id), title: String(row.reference ?? "Payment") });
  }
  const docs = await db.all<Record<string, unknown>>(
    `SELECT id, title FROM vault_documents
     WHERE holding_entity_id = ? AND LOWER(COALESCE(reference, '')) = ? AND sensitivity = 'financial'`,
    [holdingEntityId, input.reference.toLowerCase()],
  );
  for (const row of docs) {
    const key = `::${row.id}`;
    if (exactKeys.has(key)) continue;
    hits.push({ kind: "suspected_financial", vaultDocumentId: String(row.id), title: String(row.title) });
  }
  return hits;
}

export async function filedDocumentForSha(
  db: DbAdapter,
  holdingEntityId: string,
  sha256: string,
): Promise<{ id: string; title: string } | null> {
  const row = await db.get<{ id: string; title: string }>(
    `SELECT d.id, d.title FROM vault_documents d
     JOIN vault_document_versions v ON v.vault_document_id = d.id
     JOIN stored_files f ON f.id = v.stored_file_id
     WHERE d.holding_entity_id = ? AND f.sha256 = ?
     LIMIT 1`,
    [holdingEntityId, sha256],
  );
  return row ?? null;
}
