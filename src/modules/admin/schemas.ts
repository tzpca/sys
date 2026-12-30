import { z } from "zod";
import { ALL_ROLES } from "../auth/rbac.js";

export const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1),
  password: z.string().min(12),
  role: z.enum(ALL_ROLES),
});

export const patchUserSchema = z.object({
  fullName: z.string().min(1).optional(),
  role: z.enum(ALL_ROLES).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(12).optional(),
});

export const scopesSchema = z.object({
  holdingEntityIds: z.array(z.string()).default([]),
  portfolioIds: z.array(z.string()).default([]),
});

export const portfolioSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional().nullable(),
});

export const entitySchema = z.object({
  legalName: z.string().min(1),
  portfolioId: z.string().optional().nullable(),
  ownershipSplits: z
    .array(
      z.object({
        partyId: z.string().optional(),
        partyName: z.string().optional(),
        percentBps: z.number().int(),
      }),
    )
    .optional(),
  taxJurisdiction: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});
