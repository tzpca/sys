import { z } from "zod";

export const AGREEMENT_PARTY_ROLES = ["occupant", "guarantor", "co_tenant", "landlord_rep"] as const;
export const ESCALATION_TYPES = ["none", "fixed_amount", "fixed_percent", "cpi"] as const;

const cents = z.number().int().safe();

export const createAgreementSchema = z.object({
  holdingEntityId: z.string().min(1),
  code: z.string().optional(),
  spaceIds: z.array(z.string()).min(1),
  parties: z
    .array(
      z.object({
        partyId: z.string().min(1),
        role: z.enum(AGREEMENT_PARTY_ROLES),
      }),
    )
    .min(1),
  startDate: z.string().min(1),
  endDate: z.string().optional().nullable(),
  baseRentCents: cents,
  currency: z.string().optional(),
  depositCents: cents,
  escalationType: z.enum(ESCALATION_TYPES).optional(),
  escalationValue: z.unknown().optional().nullable(),
  nnnCamClauses: z.unknown().optional().nullable(),
  notes: z.string().optional().nullable(),
  activate: z.boolean().optional(),
});

export const amendAgreementSchema = z.object({
  effectiveDate: z.string().min(1),
  changeType: z.enum(["amendment", "escalation", "renewal"]),
  endDate: z.string().optional().nullable(),
  baseRentCents: cents.optional(),
  currency: z.string().optional(),
  depositCents: cents.optional(),
  escalationType: z.enum(ESCALATION_TYPES).optional(),
  escalationValue: z.unknown().optional().nullable(),
  nnnCamClauses: z.unknown().optional().nullable(),
  notes: z.string().optional().nullable(),
  reason: z.string().min(1),
});

export const terminateAgreementSchema = z.object({
  moveOutDate: z.string().min(1),
  reason: z.string().min(1),
  status: z.enum(["terminated", "settled"]).optional(),
});
