import type { DbAdapter } from "../../db/adapter.js";
import { parseJsonColumn, stringifyJson } from "../../db/adapter.js";
import { newId } from "../../ids.js";
import { nowIso } from "../../clock.js";
import { loadVaultConfig } from "./config.js";
import { getOcrAdapter } from "./ocr-factory.js";
import { getStorageAdapter } from "./storage.js";
import { suggestMatches } from "./matching.js";
import type { AuthUser } from "../auth/types.js";

const running = new Set<string>();

export async function recoverInterruptedExtractions(db: DbAdapter): Promise<void> {
  const now = nowIso();
  await db.run(
    `UPDATE extraction_attempts SET state = 'failed', error_code = 'interrupted',
       error_message = 'Extraction was interrupted and can be retried', finished_at = ?
     WHERE state IN ('queued', 'processing')`,
    [now],
  );
  await db.run(
    `UPDATE triage_items SET extraction_state = 'failed', updated_at = ?
     WHERE extraction_state IN ('queued', 'processing') AND review_state = 'awaiting_review'`,
    [now],
  );
}

export async function enqueueExtraction(db: DbAdapter, triageItemId: string): Promise<void> {
  const latest = await db.get<{ n: number }>(
    "SELECT COALESCE(MAX(attempt_number), 0) AS n FROM extraction_attempts WHERE triage_item_id = ?",
    [triageItemId],
  );
  const attemptNumber = Number(latest?.n ?? 0) + 1;
  const adapter = getOcrAdapter();
  const id = newId();
  await db.run(
    `INSERT INTO extraction_attempts (
      id, triage_item_id, attempt_number, adapter_name, adapter_version, state, result_json,
      error_code, error_message, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, 'queued', NULL, NULL, NULL, NULL, NULL)`,
    [id, triageItemId, attemptNumber, adapter.name, adapter.version],
  );
  await db.run(
    "UPDATE triage_items SET extraction_state = 'queued', updated_at = ? WHERE id = ?",
    [nowIso(), triageItemId],
  );
  queueMicrotask(() => {
    void runExtraction(db, triageItemId, id, attemptNumber);
  });
}

async function runExtraction(db: DbAdapter, triageItemId: string, attemptId: string, attemptNumber: number): Promise<void> {
  if (running.has(attemptId)) return;
  running.add(attemptId);
  const config = loadVaultConfig();
  try {
    await db.run(
      "UPDATE extraction_attempts SET state = 'processing', started_at = ? WHERE id = ?",
      [nowIso(), attemptId],
    );
    await db.run(
      "UPDATE triage_items SET extraction_state = 'processing', updated_at = ? WHERE id = ? AND review_state = 'awaiting_review'",
      [nowIso(), triageItemId],
    );
    const item = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE id = ?", [triageItemId]);
    if (!item) return;
    const file = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [item.stored_file_id]);
    if (!file) return;
    const adapter = getOcrAdapter();
    const available = await adapter.available();
    let proposal;
    if (!available.ok) {
      proposal = { text: "", fields: [], warnings: [available.reason ?? "OCR unavailable"] };
      await finishAttempt(db, item, attemptId, attemptNumber, "failed", proposal, "unavailable", available.reason ?? "OCR unavailable", "failed");
      return;
    }
    const bytes = await getStorageAdapter().get(String(file.object_key));
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), config.ocrTimeoutMs);
    });
    try {
      proposal = await Promise.race([
        adapter.extractCandidates(
          { bytes, contentType: String(file.content_type), fileName: String(file.original_filename) },
          (item.selected_category as string | null) ?? undefined,
        ),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    const empty = proposal.text.replace(/\s+/g, "").length < 8 && proposal.fields.length === 0;
    await finishAttempt(
      db,
      item,
      attemptId,
      attemptNumber,
      "succeeded",
      proposal,
      null,
      null,
      empty || proposal.warnings.some((warning) => /manual/i.test(warning)) ? "manual" : "extracted",
    );
  } catch (error) {
    const timeout = error instanceof Error && error.message === "timeout";
    const item = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE id = ?", [triageItemId]);
    if (item) {
      await finishAttempt(
        db,
        item,
        attemptId,
        attemptNumber,
        "failed",
        { text: "", fields: [], warnings: [] },
        timeout ? "timeout" : "extract_failed",
        timeout ? "Text extraction timed out" : "Text extraction failed",
        "failed",
      );
    }
  } finally {
    running.delete(attemptId);
  }
}

async function finishAttempt(
  db: DbAdapter,
  item: Record<string, unknown>,
  attemptId: string,
  attemptNumber: number,
  attemptState: "succeeded" | "failed",
  proposal: { text: string; suggestedCategory?: string; fields: unknown[]; warnings: string[] },
  errorCode: string | null,
  errorMessage: string | null,
  extractionState: string,
): Promise<void> {
  const latest = await db.get<{ n: number }>(
    "SELECT COALESCE(MAX(attempt_number), 0) AS n FROM extraction_attempts WHERE triage_item_id = ?",
    [item.id],
  );
  const current = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE id = ?", [item.id]);
  const stale = Number(latest?.n ?? 0) !== attemptNumber || current?.review_state !== "awaiting_review";
  await db.run(
    `UPDATE extraction_attempts SET state = ?, result_json = ?, error_code = ?, error_message = ?, finished_at = ? WHERE id = ?`,
    [
      stale ? "superseded" : attemptState,
      stringifyJson({
        text: proposal.text,
        suggestedCategory: proposal.suggestedCategory ?? null,
        fields: proposal.fields,
        warnings: proposal.warnings,
      }),
      errorCode,
      errorMessage,
      nowIso(),
      attemptId,
    ],
  );
  if (stale || !current) return;
  const actor: AuthUser = {
    id: String(current.uploaded_by ?? "system"),
    email: "system@example.com",
    fullName: "System",
    role: "owner_admin",
    isActive: true,
    mfaEnabled: false,
    scopes: { holdingEntityIds: [], directHoldingEntityIds: [], portfolioIds: [] },
  };
  const suggested = await suggestMatches(
    db,
    actor,
    String(current.holding_entity_id),
    { text: proposal.text, suggestedCategory: proposal.suggestedCategory, fields: proposal.fields as never, warnings: proposal.warnings },
    parseJsonColumn(current.suggested_target_json) as { targetType: string; targetId: string } | null,
  );
  await db.run(
    `UPDATE triage_items SET extraction_state = ?, detected_category = COALESCE(detected_category, ?),
       suggested_links_json = ?, sensitivity = CASE WHEN selected_category IS NULL AND CAST(? AS TEXT) IS NOT NULL THEN ? ELSE sensitivity END,
       updated_at = ? WHERE id = ? AND review_state = 'awaiting_review'`,
    [
      extractionState,
      proposal.suggestedCategory ?? null,
      stringifyJson(suggested),
      proposal.suggestedCategory ?? null,
      proposal.suggestedCategory && ["cheque", "receipt", "vendor_invoice", "bank_statement"].includes(proposal.suggestedCategory)
        ? "financial"
        : "general",
      nowIso(),
      current.id,
    ],
  );
}

export async function waitForExtraction(db: DbAdapter, triageItemId: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const row = await db.get<{ extraction_state: string }>("SELECT extraction_state FROM triage_items WHERE id = ?", [triageItemId]);
    if (row && row.extraction_state !== "queued" && row.extraction_state !== "processing") return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
