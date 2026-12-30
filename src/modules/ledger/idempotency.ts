import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { apiError, conflict } from "../../errors.js";
import { newId, nowIso } from "../../ids.js";
import type { AuthUser } from "../auth/types.js";

export function canonicalHash(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${stableStringify(nested)}`).join(",")}}`;
}

export function requireIdempotencyKey(request: FastifyRequest): string {
  const header = request.headers["idempotency-key"];
  const key = Array.isArray(header) ? header[0] : header;
  if (typeof key !== "string" || key.length < 1 || key.length > 128) {
    throw apiError(400, "idempotency_key_required", "Idempotency-Key header is required");
  }
  return key;
}

export async function withIdempotency<T>(
  db: DbAdapter,
  actor: AuthUser,
  route: string,
  key: string,
  payload: unknown,
  run: (tx: DbAdapter, recordId: string) => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T }> {
  const requestHash = canonicalHash(payload ?? {});
  return db.transaction(async (tx) => {
    const existing = await tx.get<{
      id: string;
      request_hash: string;
      response_status: number;
      response_json: string;
    }>(
      "SELECT id, request_hash, response_status, response_json FROM idempotency_keys WHERE actor_user_id = ? AND route = ? AND key = ?",
      [actor.id, route, key],
    );
    if (existing) {
      if (existing.request_hash !== requestHash) {
        throw conflict("Idempotency-Key was reused with a different payload", "idempotency_key_reused");
      }
      return { status: Number(existing.response_status), body: JSON.parse(existing.response_json) as T };
    }
    const recordId = newId();
    await tx.run(
      `INSERT INTO idempotency_keys (id, actor_user_id, route, key, request_hash, response_status, response_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [recordId, actor.id, route, key, requestHash, 0, "{}", nowIso()],
    );
    const result = await run(tx, recordId);
    await tx.run("UPDATE idempotency_keys SET response_status = ?, response_json = ? WHERE id = ?", [
      result.status,
      JSON.stringify(result.body),
      recordId,
    ]);
    return result;
  });
}
