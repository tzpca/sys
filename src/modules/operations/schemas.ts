import { z } from "zod";

export const workOrderCreateSchema = z
  .object({
    holdingEntityId: z.string().min(1),
    assetId: z.string().min(1),
    spaceId: z.string().optional().nullable(),
    title: z.string().min(1),
    description: z.string().optional().nullable(),
    category: z.string().optional().nullable(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    assigneeUserId: z.string().optional().nullable(),
    vendorPartyId: z.string().optional().nullable(),
    dueDate: z.string().optional().nullable(),
    estimatedCostCents: z.number().int().safe().optional().nullable(),
    currency: z.string().optional().nullable(),
    inspectionId: z.string().optional().nullable(),
  })
  .strict();

export const workOrderPatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: z.string().optional(),
    description: z.string().optional().nullable(),
    category: z.string().optional().nullable(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    assigneeUserId: z.string().optional().nullable(),
    vendorPartyId: z.string().optional().nullable(),
    dueDate: z.string().optional().nullable(),
    estimatedCostCents: z.number().int().safe().optional().nullable(),
  })
  .strict();

export const workOrderTransitionSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    status: z.enum(["open", "in_progress", "on_hold", "completed", "cancelled"]),
    reason: z.string().optional(),
    completionNotes: z.string().optional(),
  })
  .strict();

export const workOrderExpenseSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    mode: z.enum(["record", "link"]),
    expense: z.record(z.unknown()).optional(),
    expenseId: z.string().optional(),
  })
  .strict();

export const scheduleCreateSchema = z
  .object({
    holdingEntityId: z.string().min(1),
    title: z.string().min(1),
    assetId: z.string().min(1),
    spaceId: z.string().optional().nullable(),
    instructions: z.string().optional().nullable(),
    checklist: z.array(z.unknown()).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    assigneeUserId: z.string().optional().nullable(),
    vendorPartyId: z.string().optional().nullable(),
    startDate: z.string().min(1),
    frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
    interval: z.number().int().positive(),
  })
  .strict();

export const schedulePatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: z.string().optional(),
    instructions: z.string().optional(),
    state: z.enum(["active", "paused", "ended"]).optional(),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  })
  .strict();

export const inspectionCreateSchema = z
  .object({
    agreementId: z.string().min(1),
    type: z.enum(["move_in", "move_out", "routine"]),
    spaceIds: z.array(z.string().min(1)).min(1),
    scheduledDate: z.string().optional().nullable(),
    inspectorUserId: z.string().optional().nullable(),
    compareToInspectionId: z.string().optional().nullable(),
    items: z
      .array(
        z.object({
          spaceId: z.string().optional().nullable(),
          area: z.string().min(1),
          condition: z.string().optional(),
          notes: z.string().optional().nullable(),
        }).strict(),
      )
      .optional(),
  })
  .strict();

export const inspectionPatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    status: z.enum(["scheduled", "in_progress", "cancelled"]).optional(),
    cancelReason: z.string().optional(),
    items: z
      .array(
        z.object({
          id: z.string().optional(),
          spaceId: z.string().optional().nullable(),
          area: z.string().min(1),
          condition: z.enum(["good", "fair", "poor", "damaged", "not_applicable"]),
          notes: z.string().optional().nullable(),
          photoDocumentIds: z.array(z.string()).optional(),
        }).strict(),
      )
      .optional(),
  })
  .strict();

export const expectedVersionSchema = z.object({ expectedVersion: z.number().int().positive() }).strict();
export const reviseSchema = z.object({ reason: z.string().min(1) }).strict();

export const coiCreateSchema = z
  .object({
    holdingEntityId: z.string().min(1),
    insuredPartyId: z.string().min(1),
    holderName: z.string().optional().nullable(),
    assetId: z.string().optional().nullable(),
    spaceId: z.string().optional().nullable(),
    agreementId: z.string().optional().nullable(),
    insurer: z.string().min(1),
    policyNumber: z.string().min(1),
    coverageType: z.string().optional().nullable(),
    coverageAmountCents: z.number().int().safe().optional().nullable(),
    currency: z.string().optional().nullable(),
    effectiveDate: z.string().min(1),
    expiryDate: z.string().min(1),
    vaultDocumentId: z.string().optional().nullable(),
  })
  .strict();

export const coiPatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    holderName: z.string().optional().nullable(),
    insurer: z.string().optional(),
    coverageType: z.string().optional().nullable(),
  })
  .strict();

export const coiRenewSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    effectiveDate: z.string().min(1),
    expiryDate: z.string().min(1),
    insurer: z.string().optional(),
    policyNumber: z.string().optional(),
    vaultDocumentId: z.string().optional().nullable(),
    coverageAmountCents: z.number().int().safe().optional().nullable(),
    currency: z.string().optional().nullable(),
  })
  .strict();

export const criticalDateCreateSchema = z
  .object({
    holdingEntityId: z.string().min(1),
    title: z.string().min(1),
    type: z.string().min(1),
    dueDate: z.string().min(1),
    targetType: z.string().optional().nullable(),
    targetId: z.string().optional().nullable(),
    assigneeUserId: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
  })
  .strict();

export const criticalDatePatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: z.string().optional(),
    dueDate: z.string().optional(),
    status: z.enum(["open", "resolved", "dismissed"]).optional(),
    statusReason: z.string().optional(),
    notes: z.string().optional(),
  })
  .strict();
