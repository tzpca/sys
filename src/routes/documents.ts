import type { FastifyInstance } from "fastify";
import { DOCUMENT_BODY_LIMIT } from "../domain/documents.js";
import { queryString } from "../domain/validate.js";
import type { Services } from "../services.js";

export const DOCUMENT_ROUTE_TABLE: Array<{ method: string; path: string }> = [
  { method: "POST", path: "/api/v1/documents" },
  { method: "GET", path: "/api/v1/documents" },
  { method: "GET", path: "/api/v1/documents/:id" },
  { method: "GET", path: "/api/v1/documents/:id/content" },
  { method: "POST", path: "/api/v1/documents/:id/links" },
  { method: "DELETE", path: "/api/v1/documents/:id/links/:linkId" },
  { method: "POST", path: "/api/v1/documents/:id/scan" },
  { method: "GET", path: "/api/v1/review-queue" },
  { method: "GET", path: "/api/v1/review-queue/:id" },
  { method: "POST", path: "/api/v1/review-queue/:id/confirm" },
  { method: "POST", path: "/api/v1/review-queue/:id/reject" },
];

export async function registerDocumentRoutes(app: FastifyInstance, services: Services): Promise<void> {
  app.post("/api/v1/documents", { bodyLimit: DOCUMENT_BODY_LIMIT }, async (request, reply) => {
    const created = await services.createDocument(request.body);
    return reply.code(201).send(created);
  });

  app.get("/api/v1/documents", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listDocuments({
      q: queryString(query.q),
      category: queryString(query.category),
      targetType: queryString(query.targetType),
      targetId: queryString(query.targetId),
    });
  });

  app.get("/api/v1/documents/:id", async (request) => services.getDocument((request.params as { id: string }).id));

  app.get("/api/v1/documents/:id/content", async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const download = queryString(query.download) === "1";
    const content = await services.getDocumentContent((request.params as { id: string }).id, download);
    const disposition = `${content.download ? "attachment" : "inline"}; filename="${content.filename}"`;
    return reply
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", disposition)
      .type(content.mimeType)
      .send(Buffer.from(content.bytes));
  });

  app.post("/api/v1/documents/:id/links", async (request, reply) => {
    const result = services.addDocumentLink((request.params as { id: string }).id, request.body);
    return reply.code(result.created ? 201 : 200).send(result.link);
  });

  app.delete("/api/v1/documents/:id/links/:linkId", async (request, reply) => {
    const params = request.params as { id: string; linkId: string };
    services.deleteDocumentLink(params.id, params.linkId);
    return reply.code(204).send();
  });

  app.post("/api/v1/documents/:id/scan", async (request, reply) => {
    const item = await services.scanDocument((request.params as { id: string }).id, request.body ?? {});
    return reply.code(201).send(item);
  });

  app.get("/api/v1/review-queue", async (request) => {
    const query = request.query as Record<string, unknown>;
    return services.listReviewQueue(queryString(query.status));
  });

  app.get("/api/v1/review-queue/:id", async (request) => services.getReviewItem((request.params as { id: string }).id));

  app.post("/api/v1/review-queue/:id/confirm", async (request) =>
    services.confirmReviewItem((request.params as { id: string }).id, request.body),
  );

  app.post("/api/v1/review-queue/:id/reject", async (request) =>
    services.rejectReviewItem((request.params as { id: string }).id),
  );
}
