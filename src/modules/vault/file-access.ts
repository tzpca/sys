import type { FastifyReply, FastifyRequest } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { apiError, unauthorized } from "../../errors.js";
import { SESSION_COOKIE } from "../auth/types.js";
import type { AuthUser } from "../auth/types.js";
import { readCookie } from "../../http.js";
import { loadVaultConfig } from "./config.js";
import { categoryVisibleTo, requireTriageAccess, requireVaultView } from "./rbac.js";
import { issueFileToken, sessionHashFromCookie, verifyFileToken } from "./signed-url.js";
import { getStorageAdapter, storageIsAvailable } from "./storage.js";
import { assertEntityVisible } from "../../scope.js";

function actor(request: FastifyRequest): AuthUser {
  if (!request.user) throw unauthorized();
  return request.user;
}

export async function issueTriageAccess(db: DbAdapter, request: FastifyRequest, id: string, purpose: "preview" | "download") {
  const user = actor(request);
  requireTriageAccess(user);
  if (!storageIsAvailable()) throw apiError(503, "storage_unavailable", "Document storage is unavailable");
  const item = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE id = ?", [id]);
  if (!item) throw apiError(404, "not_found", "Not found");
  assertEntityVisible(user, String(item.holding_entity_id));
  const category = (item.selected_category ?? item.detected_category) as string | null;
  if (!categoryVisibleTo(user, category, item.uploaded_by as string | null)) throw apiError(404, "not_found", "Not found");
  const token = readCookie(request, SESSION_COOKIE);
  const issued = issueFileToken({
    kind: "triage",
    fileId: String(item.stored_file_id),
    userId: user.id,
    sessionHash: sessionHashFromCookie(token),
    entityId: String(item.holding_entity_id),
    purpose,
    ttlSeconds: loadVaultConfig().urlTtlSeconds,
  });
  return { url: `/api/v1/document-files/${issued.token}`, expiresAt: issued.expiresAt };
}

export async function issueVaultAccess(
  db: DbAdapter,
  request: FastifyRequest,
  documentId: string,
  versionId: string,
  purpose: "preview" | "download",
) {
  const user = actor(request);
  requireVaultView(user);
  if (!storageIsAvailable()) throw apiError(503, "storage_unavailable", "Document storage is unavailable");
  const version = await db.get<Record<string, unknown>>(
    "SELECT * FROM vault_document_versions WHERE id = ? AND vault_document_id = ?",
    [versionId, documentId],
  );
  if (!version) throw apiError(404, "not_found", "Not found");
  const doc = await db.get<Record<string, unknown>>("SELECT * FROM vault_documents WHERE id = ?", [documentId]);
  if (!doc) throw apiError(404, "not_found", "Not found");
  assertEntityVisible(user, String(doc.holding_entity_id));
  const token = readCookie(request, SESSION_COOKIE);
  const issued = issueFileToken({
    kind: "vault_version",
    fileId: String(version.stored_file_id),
    versionId,
    userId: user.id,
    sessionHash: sessionHashFromCookie(token),
    entityId: String(doc.holding_entity_id),
    purpose,
    ttlSeconds: loadVaultConfig().urlTtlSeconds,
  });
  return { url: `/api/v1/document-files/${issued.token}`, expiresAt: issued.expiresAt };
}

function contentDisposition(purpose: string, fileName: string): string {
  const encoded = encodeURIComponent(fileName);
  const type = purpose === "download" ? "attachment" : "inline";
  return `${type}; filename="${fileName.replaceAll('"', "")}"; filename*=UTF-8''${encoded}`;
}

export async function serveDocumentFile(db: DbAdapter, request: FastifyRequest, reply: FastifyReply, token: string) {
  const user = actor(request);
  const payload = verifyFileToken(token);
  const session = readCookie(request, SESSION_COOKIE);
  if (payload.userId !== user.id || payload.sessionHash !== sessionHashFromCookie(session)) {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  const file = await db.get<Record<string, unknown>>("SELECT * FROM stored_files WHERE id = ?", [payload.fileId]);
  if (!file) throw apiError(404, "not_found", "Not found");
  if (payload.kind === "triage") {
    requireTriageAccess(user);
    const item = await db.get<Record<string, unknown>>("SELECT * FROM triage_items WHERE stored_file_id = ?", [payload.fileId]);
    if (!item) throw apiError(404, "not_found", "Not found");
    assertEntityVisible(user, String(item.holding_entity_id));
    const category = (item.selected_category ?? item.detected_category) as string | null;
    if (!categoryVisibleTo(user, category, item.uploaded_by as string | null)) throw apiError(404, "not_found", "Not found");
  } else {
    requireVaultView(user);
    const version = await db.get<Record<string, unknown>>("SELECT * FROM vault_document_versions WHERE id = ?", [payload.versionId]);
    if (!version || String(version.stored_file_id) !== payload.fileId) throw apiError(403, "file_access_denied", "File access was denied");
    const doc = await db.get<Record<string, unknown>>("SELECT * FROM vault_documents WHERE id = ?", [version.vault_document_id]);
    if (!doc) throw apiError(404, "not_found", "Not found");
    assertEntityVisible(user, String(doc.holding_entity_id));
  }
  const bytes = await getStorageAdapter().get(String(file.object_key));
  reply.header("Content-Type", String(file.content_type));
  reply.header("Content-Disposition", contentDisposition(payload.purpose, String(file.original_filename)));
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("Cache-Control", "private, no-store");
  reply.header("Cross-Origin-Resource-Policy", "same-origin");
  return reply.send(Buffer.from(bytes));
}
