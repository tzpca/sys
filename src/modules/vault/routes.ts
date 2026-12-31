import type { FastifyInstance } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { requireIdempotencyKey, withIdempotency } from "../ledger/idempotency.js";
import { approveTriage, previewApproval, type ApproveInput } from "./approval.js";
import { archiveDocument, getVaultDocument, listVaultDocuments, patchVaultDocument, uploadReplacement } from "./documents.js";
import { issueTriageAccess, issueVaultAccess, serveDocumentFile } from "./file-access.js";
import {
  approveSchema,
  draftSchema,
  fileAccessSchema,
  parseStrict,
  reasonVersionSchema,
  rejectSchema,
  replacementSchema,
  restoreSchema,
  uploadSchema,
  vaultPatchSchema,
} from "./schemas.js";
import {
  documentsConfig,
  getTriage,
  listTriage,
  patchTriage,
  rejectTriage,
  restoreTriage,
  retryExtraction,
  uploadTriage,
} from "./triage.js";

const UPLOAD_LIMIT = 15 * 1024 * 1024;

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) throw unauthorized();
  return request.user;
}

export async function registerVaultRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/documents/config", async () => documentsConfig());

  app.get("/api/v1/triage", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listTriage(db, actor(request), parsePage(query), {
      reviewState: typeof query.reviewState === "string" ? query.reviewState : undefined,
      holdingEntityId: typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined,
      category: typeof query.category === "string" ? query.category : undefined,
    });
  });

  app.post("/api/v1/triage", { bodyLimit: UPLOAD_LIMIT }, async (request, reply) => {
    const key = requireIdempotencyKey(request);
    const body = parseStrict(uploadSchema, request.body);
    const result = await withIdempotency(db, actor(request), "POST /triage", key, body, async (tx) => ({
      status: 201,
      body: await uploadTriage(tx, actor(request), body, request.correlationId),
    }));
    return reply.code(result.status).send(result.body);
  });

  app.get("/api/v1/triage/:id", async (request) => getTriage(db, actor(request), (request.params as { id: string }).id));

  app.patch("/api/v1/triage/:id", async (request) => {
    const body = parseStrict(draftSchema, request.body);
    return patchTriage(db, actor(request), (request.params as { id: string }).id, body, request.correlationId);
  });

  app.post("/api/v1/triage/:id/extract", async (request) =>
    retryExtraction(db, actor(request), (request.params as { id: string }).id, request.correlationId),
  );

  app.post("/api/v1/triage/:id/preview", async (request) => {
    const body = parseStrict(approveSchema, request.body);
    return previewApproval(db, actor(request), (request.params as { id: string }).id, body as ApproveInput);
  });

  app.post("/api/v1/triage/:id/approve", async (request, reply) => {
    const key = requireIdempotencyKey(request);
    const body = parseStrict(approveSchema, request.body);
    const result = await withIdempotency(db, actor(request), "POST /triage/:id/approve", key, body, async (tx, recordId) => ({
      status: 200,
      body: await approveTriage(tx, actor(request), (request.params as { id: string }).id, body as ApproveInput, request.correlationId, recordId),
    }));
    return reply.code(result.status).send(result.body);
  });

  app.post("/api/v1/triage/:id/reject", async (request) => {
    const body = parseStrict(rejectSchema, request.body);
    return rejectTriage(db, actor(request), (request.params as { id: string }).id, body, request.correlationId);
  });

  app.post("/api/v1/triage/:id/restore", async (request) => {
    const body = parseStrict(restoreSchema, request.body);
    return restoreTriage(db, actor(request), (request.params as { id: string }).id, body, request.correlationId);
  });

  app.post("/api/v1/triage/:id/file-access", async (request) => {
    const body = parseStrict(fileAccessSchema, request.body);
    return issueTriageAccess(db, request, (request.params as { id: string }).id, body.purpose);
  });

  app.get("/api/v1/vault/documents", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listVaultDocuments(db, actor(request), parsePage(query), {
      holdingEntityId: typeof query.holdingEntityId === "string" ? query.holdingEntityId : undefined,
      assetId: typeof query.assetId === "string" ? query.assetId : undefined,
      spaceId: typeof query.spaceId === "string" ? query.spaceId : undefined,
      partyId: typeof query.partyId === "string" ? query.partyId : undefined,
      agreementId: typeof query.agreementId === "string" ? query.agreementId : undefined,
      category: typeof query.category === "string" ? query.category : undefined,
      status: typeof query.status === "string" ? query.status : undefined,
      year: typeof query.year === "string" ? query.year : undefined,
      q: typeof query.q === "string" ? query.q : undefined,
    });
  });

  app.get("/api/v1/vault/documents/:id", async (request) =>
    getVaultDocument(db, actor(request), (request.params as { id: string }).id),
  );

  app.patch("/api/v1/vault/documents/:id", async (request) => {
    const body = parseStrict(vaultPatchSchema, request.body);
    return patchVaultDocument(db, actor(request), (request.params as { id: string }).id, body, request.correlationId);
  });

  app.post("/api/v1/vault/documents/:id/versions", { bodyLimit: UPLOAD_LIMIT }, async (request, reply) => {
    const key = requireIdempotencyKey(request);
    const body = parseStrict(replacementSchema, request.body);
    const result = await withIdempotency(db, actor(request), "POST /vault/documents/:id/versions", key, body, async (tx) => ({
      status: 201,
      body: await uploadReplacement(tx, actor(request), (request.params as { id: string }).id, body, request.correlationId),
    }));
    return reply.code(result.status).send(result.body);
  });

  app.post("/api/v1/vault/documents/:id/archive", async (request) => {
    const body = parseStrict(reasonVersionSchema, request.body);
    return archiveDocument(db, actor(request), (request.params as { id: string }).id, body, request.correlationId, false);
  });

  app.post("/api/v1/vault/documents/:id/restore", async (request) => {
    const body = parseStrict(reasonVersionSchema, request.body);
    return archiveDocument(db, actor(request), (request.params as { id: string }).id, body, request.correlationId, true);
  });

  app.post("/api/v1/vault/documents/:id/versions/:versionId/file-access", async (request) => {
    const body = parseStrict(fileAccessSchema, request.body);
    const params = request.params as { id: string; versionId: string };
    return issueVaultAccess(db, request, params.id, params.versionId, body.purpose);
  });

  app.get("/api/v1/document-files/:token", async (request, reply) =>
    serveDocumentFile(db, request, reply, (request.params as { token: string }).token),
  );
}

export function assertNoUnknown(body: unknown): void {
  if (body && typeof body !== "object") throw badRequest("Invalid input");
}
