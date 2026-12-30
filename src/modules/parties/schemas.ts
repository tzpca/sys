import { z } from "zod";

export const PARTY_ROLES = ["occupant", "guarantor", "vendor", "owner_partner", "contact"] as const;

export const partySchema = z.object({
  kind: z.enum(["person", "organization"]),
  displayName: z.string().min(1),
  email: z.string().email().optional().nullable(),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  taxProfile: z.unknown().optional().nullable(),
  insuranceProfile: z.unknown().optional().nullable(),
  notes: z.string().optional().nullable(),
  roles: z
    .array(
      z.object({
        role: z.enum(PARTY_ROLES),
        holdingEntityId: z.string().optional().nullable(),
        notes: z.string().optional().nullable(),
      }),
    )
    .optional(),
});
