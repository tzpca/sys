import type { AuthUser } from "../modules/auth/types.js";

declare module "fastify" {
  interface FastifyRequest {
    correlationId: string;
    user: AuthUser | null;
  }
}
