import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, notFound } from "../../errors.js";
import { assertEntityVisible } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { partyVisibleTo } from "../parties/service.js";

export interface LinkInput {
  targetType: string;
  targetId: string;
}

export async function assertLinkAllowed(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  link: LinkInput,
  selectedAssetId?: string | null,
): Promise<void> {
  const { targetType, targetId } = link;
  if (targetType === "holding_entity") {
    if (targetId !== holdingEntityId) throw badRequest("Links must stay in the same Holding Entity");
    assertEntityVisible(actor, targetId);
    return;
  }
  if (targetType === "asset") {
    const row = await db.get<{ holding_entity_id: string }>("SELECT holding_entity_id FROM assets WHERE id = ?", [targetId]);
    if (!row) throw notFound();
    if (row.holding_entity_id !== holdingEntityId) throw badRequest("Links must stay in the same Holding Entity");
    assertEntityVisible(actor, row.holding_entity_id);
    return;
  }
  if (targetType === "space") {
    const row = await db.get<{ asset_id: string; holding_entity_id: string }>(
      "SELECT s.asset_id, a.holding_entity_id FROM spaces s JOIN assets a ON a.id = s.asset_id WHERE s.id = ?",
      [targetId],
    );
    if (!row) throw notFound();
    if (row.holding_entity_id !== holdingEntityId) throw badRequest("Links must stay in the same Holding Entity");
    if (selectedAssetId && row.asset_id !== selectedAssetId) throw badRequest("Space does not belong to the selected Asset");
    assertEntityVisible(actor, row.holding_entity_id);
    return;
  }
  if (targetType === "party") {
    if (!(await partyVisibleTo(db, actor, targetId))) throw notFound();
    const role = await db.get(
      "SELECT id FROM party_roles WHERE party_id = ? AND holding_entity_id = ?",
      [targetId, holdingEntityId],
    );
    const agreement = await db.get(
      `SELECT ap.party_id FROM agreement_parties ap JOIN agreements a ON a.id = ap.agreement_id
       WHERE ap.party_id = ? AND a.holding_entity_id = ?`,
      [targetId, holdingEntityId],
    );
    if (!role && !agreement) throw badRequest("Party is not available in this Holding Entity");
    return;
  }
  const tableByType: Record<string, { table: string; entityColumn: string }> = {
    agreement: { table: "agreements", entityColumn: "holding_entity_id" },
    journal_entry: { table: "journal_entries", entityColumn: "holding_entity_id" },
    expense: { table: "expenses", entityColumn: "holding_entity_id" },
    payment: { table: "payments", entityColumn: "holding_entity_id" },
    work_order: { table: "work_orders", entityColumn: "holding_entity_id" },
    inspection: { table: "inspections", entityColumn: "holding_entity_id" },
    coi: { table: "cois", entityColumn: "holding_entity_id" },
    critical_date: { table: "critical_dates", entityColumn: "holding_entity_id" },
  };
  const meta = tableByType[targetType];
  if (!meta) throw badRequest("Unknown link target");
  const row = await db.get<Record<string, unknown>>(`SELECT ${meta.entityColumn} AS holding_entity_id FROM ${meta.table} WHERE id = ?`, [targetId]);
  if (!row) throw notFound();
  if (String(row.holding_entity_id) !== holdingEntityId) throw badRequest("Links must stay in the same Holding Entity");
  assertEntityVisible(actor, String(row.holding_entity_id));
}

export async function insertLink(
  db: DbAdapter,
  actor: AuthUser,
  documentId: string,
  holdingEntityId: string,
  link: LinkInput,
  createdAt: string,
  newId: () => string,
): Promise<void> {
  const existing = await db.get(
    `SELECT id FROM document_links WHERE vault_document_id = ? AND target_type = ? AND target_id = ? AND removed_at IS NULL`,
    [documentId, link.targetType, link.targetId],
  );
  if (existing) return;
  await db.run(
    `INSERT INTO document_links (
      id, vault_document_id, holding_entity_id, target_type, target_id, created_by, created_at, removed_at, removed_by, remove_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`,
    [newId(), documentId, holdingEntityId, link.targetType, link.targetId, actor.id, createdAt],
  );
}
