import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn } from "../../db/adapter.js";
import { apiError, badRequest, conflict, notFound } from "../../errors.js";
import { newId } from "../../ids.js";
import { nowIso } from "../../clock.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { postExpense, previewExpense, type ExpenseInput } from "../ledger/expenses.js";
import { postPayment, previewPayment, type PaymentInput } from "../ledger/payments.js";
import { requireLedgerCapability } from "../ledger/rbac.js";
import { isDocumentCategory, sensitivityFor } from "./config.js";
import { filedDocumentForSha, findExactFileDuplicates, findExactFinancialDuplicates, findSuspectedFinancialDuplicates } from "./duplicates.js";
import { assertLinkAllowed, insertLink, type LinkInput } from "./links.js";
import { assertCategoryManageable, requireTriageWrite } from "./rbac.js";
import { getTriage, loadVisibleTriage } from "./triage.js";
import { getVaultDocument } from "./documents.js";

export interface ApproveInput {
  expectedVersion: number;
  title: string;
  category: string;
  documentDate?: string | null;
  reference?: string | null;
  metadata?: Record<string, unknown>;
  links?: LinkInput[];
  action: {
    type: string;
    expense?: ExpenseInput;
    payment?: PaymentInput;
    ledgerType?: "expense" | "payment" | "journal_entry";
    ledgerId?: string;
    existingDocumentId?: string;
    coi?: Record<string, unknown>;
    agreementId?: string;
    inspectionId?: string;
    inspectionItemId?: string;
  };
  duplicateOverrideReason?: string;
}

function draftValue(draft: unknown, key: string): unknown {
  if (draft && typeof draft === "object" && key in (draft as Record<string, unknown>)) {
    return (draft as Record<string, unknown>)[key];
  }
  return undefined;
}

export async function previewApproval(db: DbAdapter, actor: AuthUser, id: string, input: ApproveInput) {
  requireTriageWrite(actor);
  const item = await loadVisibleTriage(db, actor, id);
  const file = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [item.stored_file_id]);
  if (!file) throw notFound();
  const financialQuery = {
    amountCents: input.action.expense?.amountCents ?? input.action.payment?.amountCents
      ?? (typeof input.metadata?.amountCents === "number" ? input.metadata.amountCents : Number(draftValue(parseJsonColumn(item.draft_json), "amountCents") ?? 0) || null),
    currency: input.action.expense?.currency ?? input.action.payment?.currency ?? (input.metadata?.currency as string | undefined) ?? "CAD",
    reference: input.reference ?? input.action.expense?.reference ?? input.action.payment?.reference ?? null,
    partyId: (input.links ?? []).find((link) => link.targetType === "party")?.targetId
      ?? input.action.expense?.vendorPartyId ?? input.action.payment?.partyId ?? null,
  };
  const duplicates = [
    ...(await findExactFileDuplicates(db, actor, String(item.holding_entity_id), String(file.sha256), id)),
    ...(await findSuspectedFinancialDuplicates(db, String(item.holding_entity_id), financialQuery)),
  ];
  let ledgerPreview: unknown = null;
  if (input.action.type === "record_expense" && input.action.expense) {
    ledgerPreview = await previewExpense(db, actor, input.action.expense);
  }
  if (input.action.type === "log_payment" && input.action.payment) {
    ledgerPreview = await previewPayment(db, actor, input.action.payment);
  }
  if (input.action.type === "save_coi") {
    assertCoiApprovalFields(input.action.coi);
  }
  return {
    triageItemId: id,
    title: input.title,
    category: input.category,
    links: input.links ?? [],
    action: input.action.type,
    duplicates,
    ledgerPreview,
    coi: input.action.type === "save_coi" ? input.action.coi ?? null : null,
    createsLedgerEntry: input.action.type === "record_expense" || input.action.type === "log_payment",
  };
}

function assertCoiApprovalFields(coi: Record<string, unknown> | undefined) {
  if (!coi) throw badRequest("Insurance certificate details are required");
  for (const field of ["insuredPartyId", "insurer", "policyNumber", "effectiveDate", "expiryDate"]) {
    if (typeof coi[field] !== "string" || !String(coi[field]).trim()) {
      throw badRequest(`${field} is required`);
    }
  }
}

export async function approveTriage(
  db: DbAdapter,
  actor: AuthUser,
  id: string,
  input: ApproveInput,
  correlationId: string,
  idempotencyRecordId: string,
) {
  requireTriageWrite(actor);
  const item = await loadVisibleTriage(db, actor, id);
  if (item.review_state !== "awaiting_review") throw conflict("This file was already reviewed", "already_reviewed");
  if (Number(item.version) !== input.expectedVersion) throw conflict("This file was changed by someone else.", "stale_version");
  if (!input.title?.trim()) throw badRequest("Title is required");
  if (!isDocumentCategory(input.category)) throw badRequest("Unknown category");
  const originalCategory = (item.selected_category ?? item.detected_category) as string | null;
  assertCategoryManageable(actor, originalCategory, item.uploaded_by as string | null);
  assertCategoryManageable(actor, input.category, actor.id);

  const file = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [item.stored_file_id]);
  if (!file) throw notFound();
  const holdingEntityId = String(item.holding_entity_id);
  const filed = await filedDocumentForSha(db, holdingEntityId, String(file.sha256));

  if (input.action.type === "link_existing_document") {
    const targetId = input.action.existingDocumentId ?? filed?.id;
    if (!targetId) throw badRequest("Select an existing Vault document");
    if (filed && targetId !== filed.id) throw conflict("Exact duplicate files must link to the existing Vault document", "duplicate_file");
    const existing = await db.get<Record<string, unknown>>(
      "SELECT * FROM vault_documents WHERE id = ? AND holding_entity_id = ? AND status = 'active'",
      [targetId, holdingEntityId],
    );
    if (!existing) throw notFound("Vault document not found");
    const links = input.links ?? [];
    const assetLink = links.find((link) => link.targetType === "asset");
    for (const link of links) {
      await assertLinkAllowed(db, actor, holdingEntityId, link, assetLink?.targetId);
    }
    const now = nowIso();
    for (const link of links) {
      await insertLink(db, actor, targetId, holdingEntityId, link, now, newId);
    }
    await db.run(
      `UPDATE triage_items SET review_state = 'approved', vault_document_id = ?, version = version + 1, updated_at = ? WHERE id = ?`,
      [targetId, now, id],
    );
    await writeAudit(db, {
      actor, action: "document.triage.approve", targetType: "triage_item", targetId: id,
      holdingEntityId, category: "document", after: { linkedDocumentId: targetId, action: "link_existing_document" }, correlationId,
    });
    return { triage: await getTriage(db, actor, id), document: await getVaultDocument(db, actor, targetId) };
  }

  if (filed && !item.replacement_for_document_id) {
    throw conflict("An exact copy of an already filed file can only add links to the existing document", "duplicate_file");
  }

  const links = [...(input.links ?? [])];
  if (links.length === 0) {
    links.push({ targetType: "holding_entity", targetId: holdingEntityId });
  }
  const assetLink = links.find((link) => link.targetType === "asset");
  for (const link of links) {
    await assertLinkAllowed(db, actor, holdingEntityId, link, assetLink?.targetId);
  }

  if (input.action.type === "record_expense" || input.action.type === "log_payment") {
    const partyId = links.find((link) => link.targetType === "party")?.targetId ?? input.action.expense?.vendorPartyId ?? input.action.payment?.partyId;
    const amount = input.action.expense?.amountCents ?? input.action.payment?.amountCents;
    const reference = input.reference ?? input.action.expense?.reference ?? input.action.payment?.reference;
    const query = {
      partyId,
      amountCents: amount ?? null,
      currency: input.action.expense?.currency ?? input.action.payment?.currency ?? "CAD",
      reference: reference ?? null,
    };
    const exact = await findExactFinancialDuplicates(db, holdingEntityId, query);
    if (exact.length > 0) {
      throw conflict("An exact financial duplicate already exists; link the existing record instead", "duplicate_financial_record");
    }
    const suspected = (await findSuspectedFinancialDuplicates(db, holdingEntityId, query)).filter((hit) => hit.kind === "suspected_financial");
    if (suspected.length > 0 && !input.duplicateOverrideReason) {
      throw conflict("A suspected duplicate needs an override reason", "duplicate_financial_record");
    }
  }

  const now = nowIso();
  let documentId = item.replacement_for_document_id ? String(item.replacement_for_document_id) : newId();
  if (item.replacement_for_document_id) {
    const existing = await db.get<Record<string, unknown>>("SELECT * FROM vault_documents WHERE id = ?", [documentId]);
    if (!existing) throw notFound();
    const nextVersion = Number(existing.current_version_number) + 1;
    await db.run(
      `INSERT INTO vault_document_versions (
        id, vault_document_id, version_number, stored_file_id, source_triage_item_id, approved_by, approved_at, reason
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [newId(), documentId, nextVersion, item.stored_file_id, id, actor.id, now, "Replacement version"],
    );
    await db.run(
      `UPDATE vault_documents SET current_version_number = ?, title = ?, category = ?, sensitivity = ?, document_date = ?,
         reference = ?, version = version + 1, updated_at = ? WHERE id = ?`,
      [nextVersion, input.title.trim(), input.category, sensitivityFor(input.category), input.documentDate ?? null, input.reference ?? null, now, documentId],
    );
  } else {
    await db.run(
      `INSERT INTO vault_documents (
        id, holding_entity_id, title, category, sensitivity, document_date, reference, metadata_json,
        current_version_number, status, approved_by, approved_at, source_triage_item_id, version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?, ?, 1, ?, ?)`,
      [
        documentId, holdingEntityId, input.title.trim(), input.category, sensitivityFor(input.category),
        input.documentDate ?? null, input.reference ?? null, JSON.stringify(input.metadata ?? {}),
        actor.id, now, id, now, now,
      ],
    );
    await db.run(
      `INSERT INTO vault_document_versions (
        id, vault_document_id, version_number, stored_file_id, source_triage_item_id, approved_by, approved_at, reason
      ) VALUES (?, ?, 1, ?, ?, ?, ?, NULL)`,
      [newId(), documentId, item.stored_file_id, id, actor.id, now],
    );
  }

  for (const link of links) {
    await insertLink(db, actor, documentId, holdingEntityId, link, now, newId);
  }

  let created: Record<string, unknown> = {};
  if (input.action.type === "record_expense") {
    requireLedgerCapability(actor.role, "record_expenses");
    if (!input.action.expense) throw badRequest("Expense details are required");
    const expense = await postExpense(
      db,
      actor,
      { ...input.action.expense, holdingEntityId, sourceDocumentType: "vault_document", sourceDocumentId: documentId },
      correlationId,
      idempotencyRecordId,
    );
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "expense", targetId: String(expense.id) }, now, newId);
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "journal_entry", targetId: String(expense.journalEntryId) }, now, newId);
    created = { expenseId: expense.id, journalEntryId: expense.journalEntryId };
  } else if (input.action.type === "log_payment") {
    requireLedgerCapability(actor.role, "log_payments");
    if (!input.action.payment) throw badRequest("Payment details are required");
    const payment = await postPayment(
      db,
      actor,
      { ...input.action.payment, sourceDocumentType: "vault_document", sourceDocumentId: documentId },
      correlationId,
      idempotencyRecordId,
    );
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "payment", targetId: String(payment.id) }, now, newId);
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "journal_entry", targetId: String(payment.journalEntryId) }, now, newId);
    created = { paymentId: payment.id, journalEntryId: payment.journalEntryId };
  } else if (input.action.type === "link_existing_ledger") {
    if (!input.action.ledgerType || !input.action.ledgerId) throw badRequest("Ledger record is required");
    if (input.action.ledgerType === "expense") requireLedgerCapability(actor.role, "record_expenses");
    if (input.action.ledgerType === "payment") requireLedgerCapability(actor.role, "log_payments");
    await assertLinkAllowed(db, actor, holdingEntityId, { targetType: input.action.ledgerType, targetId: input.action.ledgerId });
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: input.action.ledgerType, targetId: input.action.ledgerId }, now, newId);
    created = { ledgerType: input.action.ledgerType, ledgerId: input.action.ledgerId };
  } else if (input.action.type === "save_coi") {
    assertCoiApprovalFields(input.action.coi);
    const { createCoiFromApproval } = await import("../operations/coi.js");
    const coi = await createCoiFromApproval(db, actor, holdingEntityId, documentId, input.action.coi ?? {}, correlationId);
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "coi", targetId: String(coi.id) }, now, newId);
    created = { coiId: coi.id };
  } else if (input.action.type === "attach_agreement_document") {
    if (!input.action.agreementId) throw badRequest("Agreement is required");
    await assertLinkAllowed(db, actor, holdingEntityId, { targetType: "agreement", targetId: input.action.agreementId });
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "agreement", targetId: input.action.agreementId }, now, newId);
  } else if (input.action.type === "attach_inspection_file") {
    if (!input.action.inspectionId) throw badRequest("Inspection is required");
    await assertLinkAllowed(db, actor, holdingEntityId, { targetType: "inspection", targetId: input.action.inspectionId });
    await insertLink(db, actor, documentId, holdingEntityId, { targetType: "inspection", targetId: input.action.inspectionId }, now, newId);
    if (input.action.inspectionItemId) {
      const existingPhoto = await db.get(
        "SELECT inspection_item_id FROM inspection_item_photos WHERE inspection_item_id = ? AND vault_document_id = ?",
        [input.action.inspectionItemId, documentId],
      );
      if (!existingPhoto) {
        await db.run(
          "INSERT INTO inspection_item_photos (inspection_item_id, vault_document_id) VALUES (?, ?)",
          [input.action.inspectionItemId, documentId],
        );
      }
    }
  } else if (input.action.type !== "file_only") {
    throw badRequest("Unknown approval action");
  }

  await db.run(
    `UPDATE triage_items SET review_state = 'approved', vault_document_id = ?, selected_category = ?, sensitivity = ?,
       version = version + 1, updated_at = ? WHERE id = ?`,
    [documentId, input.category, sensitivityFor(input.category), now, id],
  );
  await writeAudit(db, {
    actor,
    action: "document.triage.approve",
    targetType: "vault_document",
    targetId: documentId,
    holdingEntityId,
    category: "document",
    after: { title: input.title.trim(), category: input.category, action: input.action.type, ...created, override: input.duplicateOverrideReason ?? null },
    correlationId,
  });
  return {
    triage: await getTriage(db, actor, id),
    document: await getVaultDocument(db, actor, documentId),
    created,
  };
}
