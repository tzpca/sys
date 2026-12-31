import type { DbAdapter } from "../../db/adapter.js";
import { notFound } from "../../errors.js";
import { newId } from "../../ids.js";
import { nowIso, todayUtc } from "../../clock.js";
import { assertEntityVisible } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import type { AuthUser } from "../auth/types.js";
import { loadVaultConfig } from "../vault/config.js";
import { listCriticalDates } from "./critical-dates.js";
import { requireOperationsView, requireOperationsWrite } from "./rbac.js";

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function encodeId(alertKey: string): string {
  return Buffer.from(alertKey, "utf8").toString("base64url");
}

function decodeId(id: string): string {
  return Buffer.from(id, "base64url").toString("utf8");
}

export async function computeAlerts(db: DbAdapter, actor: AuthUser, includeAcknowledged = false) {
  requireOperationsView(actor);
  const today = todayUtc();
  const thresholds = loadVaultConfig().alertThresholds;
  const dates = await listCriticalDates(db, actor, { limit: 200, offset: 0 });
  const alerts = [];
  for (const item of dates.items) {
    if (item.status !== "open") continue;
    if (item.type !== "coi_expiry" && item.source !== "custom" && item.type !== "lease_end" && item.type !== "renewal" && item.type !== "escalation") {
      // still alert on COIs and critical dates; include custom and COI/lease
    }
    const remaining = daysBetween(today, item.dueDate);
    let threshold: string | null = null;
    if (remaining < 0) threshold = "overdue";
    else {
      const reached = thresholds.filter((value) => remaining <= value).sort((a, b) => a - b);
      if (reached.length > 0) threshold = String(reached[0]);
    }
    if (!threshold) continue;
    const sourceType = item.source === "custom" ? "critical_date" : item.type;
    const sourceId = item.targetId ?? item.id;
    const alertKey = `${sourceType}:${sourceId}:${item.dueDate}:${threshold}`;
    const ack = await db.get(
      "SELECT id FROM alert_acknowledgements WHERE holding_entity_id = ? AND alert_key = ?",
      [item.holdingEntityId, alertKey],
    );
    if (ack && !includeAcknowledged) continue;
    const label =
      remaining < 0
        ? `${item.reason} — overdue`
        : remaining === 0
          ? `${item.reason} today`
          : `${item.reason} in ${remaining} days`;
    alerts.push({
      id: encodeId(alertKey),
      alertKey,
      holdingEntityId: item.holdingEntityId,
      sourceType,
      sourceId,
      dueDate: item.dueDate,
      threshold,
      remainingDays: remaining,
      label,
      acknowledged: Boolean(ack),
      href: item.targetType === "coi" ? `/operations/coi/${item.targetId}` : item.targetType === "agreement" ? `/agreements/${item.targetId}` : "/operations?section=insurance",
    });
  }
  const seen = new Set<string>();
  return alerts.filter((alert) => {
    if (seen.has(alert.alertKey)) return false;
    seen.add(alert.alertKey);
    return true;
  });
}

export async function listAlerts(db: DbAdapter, actor: AuthUser) {
  const items = await computeAlerts(db, actor, false);
  return { items, total: items.length };
}

export async function acknowledgeAlert(db: DbAdapter, actor: AuthUser, id: string, correlationId: string) {
  requireOperationsWrite(actor);
  const alertKey = decodeId(id);
  const alerts = await computeAlerts(db, actor, true);
  const alert = alerts.find((item) => item.id === id || item.alertKey === alertKey);
  if (!alert) throw notFound();
  assertEntityVisible(actor, alert.holdingEntityId);
  const existing = await db.get(
    "SELECT id FROM alert_acknowledgements WHERE holding_entity_id = ? AND alert_key = ?",
    [alert.holdingEntityId, alert.alertKey],
  );
  if (!existing) {
    await db.run(
      "INSERT INTO alert_acknowledgements (id, holding_entity_id, alert_key, acknowledged_by, acknowledged_at) VALUES (?, ?, ?, ?, ?)",
      [newId(), alert.holdingEntityId, alert.alertKey, actor.id, nowIso()],
    );
  }
  await writeAudit(db, {
    actor, action: "operations.alert.acknowledge", targetType: "critical_date", targetId: alert.sourceId,
    holdingEntityId: alert.holdingEntityId, category: "operations",
    after: { alertKey: alert.alertKey }, correlationId,
  });
  return { id, acknowledged: true, alertKey: alert.alertKey };
}
