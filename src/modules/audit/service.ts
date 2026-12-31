import type { DbAdapter } from "../../db/adapter.js";
import { stringifyJson } from "../../db/adapter.js";
import { newId, nowIso } from "../../ids.js";
import type { AuthUser } from "../auth/types.js";

const SECRET_KEY = /password|passwordhash|token|cookie|session|secret|authorization/i;

export type AuditCategory = "auth" | "admin" | "leasing" | "asset" | "party" | "financial" | "document" | "operations";

export interface AuditInput {
  actor: AuthUser | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  holdingEntityId?: string | null;
  category: AuditCategory;
  before?: unknown;
  after?: unknown;
  correlationId: string;
}

export function scrubSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => scrubSecrets(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key)) {
        continue;
      }
      out[key] = scrubSecrets(nested);
    }
    return out;
  }
  return value;
}

export async function writeAudit(db: DbAdapter, input: AuditInput): Promise<void> {
  await db.run(
    `INSERT INTO audit_events (
      id, actor_user_id, actor_role, action, target_type, target_id,
      holding_entity_id, category, before_json, after_json, correlation_id, occurred_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId(),
      input.actor?.id ?? null,
      input.actor?.role ?? null,
      input.action,
      input.targetType,
      input.targetId ?? null,
      input.holdingEntityId ?? null,
      input.category,
      stringifyJson(scrubSecrets(input.before ?? null)),
      stringifyJson(scrubSecrets(input.after ?? null)),
      input.correlationId,
      nowIso(),
    ],
  );
}
