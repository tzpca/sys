import type { DbAdapter } from "../../db/adapter.js";
import { entityFilterSql } from "../../scope.js";
import type { AuthUser } from "../auth/types.js";
import { partyVisibleTo } from "../parties/service.js";
import type { StructuredProposal } from "../../extensions/ocr.js";

export interface SuggestedLink {
  targetType: string;
  targetId: string;
  label: string;
  explanation: string;
}

function field(proposal: StructuredProposal, name: string): string | undefined {
  return proposal.fields.find((item) => item.name === name)?.value;
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export async function suggestMatches(
  db: DbAdapter,
  actor: AuthUser,
  holdingEntityId: string,
  proposal: StructuredProposal,
  suggestedTarget?: { targetType: string; targetId: string; label?: string } | null,
): Promise<SuggestedLink[]> {
  const suggestions: SuggestedLink[] = [];
  if (suggestedTarget) {
    suggestions.push({
      targetType: suggestedTarget.targetType,
      targetId: suggestedTarget.targetId,
      label: suggestedTarget.label ?? suggestedTarget.targetId,
      explanation: "Suggested from the record you started on",
    });
  }
  const partyName = field(proposal, "partyName");
  const propertyRef = field(proposal, "propertyRef");
  const reference = field(proposal, "reference");
  const amount = field(proposal, "amountCents");
  const filter = entityFilterSql(actor, "holding_entity_id");

  if (partyName) {
    const parties = await db.all<Record<string, unknown>>("SELECT id, display_name FROM parties");
    for (const party of parties) {
      if (!(await partyVisibleTo(db, actor, String(party.id)))) continue;
      if (normalize(String(party.display_name)).includes(normalize(partyName)) || normalize(partyName).includes(normalize(String(party.display_name)))) {
        suggestions.push({
          targetType: "party",
          targetId: String(party.id),
          label: String(party.display_name),
          explanation: "Name matches this party",
        });
        const agreements = await db.all<Record<string, unknown>>(
          `SELECT a.id, a.code FROM agreements a
           JOIN agreement_parties ap ON ap.agreement_id = a.id
           WHERE ap.party_id = ? AND a.holding_entity_id = ?`,
          [party.id, holdingEntityId],
        );
        for (const agreement of agreements) {
          suggestions.push({
            targetType: "agreement",
            targetId: String(agreement.id),
            label: String(agreement.code),
            explanation: "Tenant name matches this Agreement",
          });
        }
      }
    }
  }

  const assets = await db.all<Record<string, unknown>>(
    `SELECT id, name, address FROM assets WHERE holding_entity_id = ? AND ${filter.sql}`,
    [holdingEntityId, ...filter.params],
  );
  for (const asset of assets) {
    const hay = `${asset.name} ${asset.address ?? ""}`.toLowerCase();
    if (propertyRef && hay.includes(normalize(propertyRef))) {
      suggestions.push({
        targetType: "asset",
        targetId: String(asset.id),
        label: String(asset.name),
        explanation: "Property reference matches this Asset",
      });
    }
  }

  const spaces = await db.all<Record<string, unknown>>(
    `SELECT s.id, s.code, s.name FROM spaces s JOIN assets a ON a.id = s.asset_id
     WHERE a.holding_entity_id = ? AND ${entityFilterSql(actor, "a.holding_entity_id").sql}`,
    [holdingEntityId, ...filter.params],
  );
  for (const space of spaces) {
    const hay = `${space.code} ${space.name}`.toLowerCase();
    if (propertyRef && hay.includes(normalize(propertyRef))) {
      suggestions.push({
        targetType: "space",
        targetId: String(space.id),
        label: `${space.code} ${space.name}`,
        explanation: "Unit reference matches this Space",
      });
    }
  }

  if (reference && amount) {
    const expenses = await db.all<Record<string, unknown>>(
      `SELECT id, reference, amount_cents FROM expenses WHERE holding_entity_id = ? AND LOWER(COALESCE(reference, '')) = ? AND amount_cents = ?`,
      [holdingEntityId, reference.toLowerCase(), Number(amount)],
    );
    for (const expense of expenses) {
      suggestions.push({
        targetType: "expense",
        targetId: String(expense.id),
        label: String(expense.reference ?? expense.id),
        explanation: "Reference and amount match this expense",
      });
    }
    const payments = await db.all<Record<string, unknown>>(
      `SELECT id, reference, amount_cents FROM payments WHERE holding_entity_id = ? AND LOWER(COALESCE(reference, '')) = ? AND amount_cents = ?`,
      [holdingEntityId, reference.toLowerCase(), Number(amount)],
    );
    for (const payment of payments) {
      suggestions.push({
        targetType: "payment",
        targetId: String(payment.id),
        label: String(payment.reference ?? payment.id),
        explanation: "Reference and amount match this payment",
      });
    }
  }

  const seen = new Set<string>();
  return suggestions.filter((item) => {
    const key = `${item.targetType}:${item.targetId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 20);
}
