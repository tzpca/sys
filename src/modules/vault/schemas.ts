import { z } from "zod";
import { badRequest } from "../../errors.js";
import { DOCUMENT_CATEGORIES } from "./config.js";

export const uploadSchema = z
  .object({
    holdingEntityId: z.string().min(1),
    fileName: z.string().min(1),
    contentBase64: z.string().min(1),
    contentType: z.string().optional(),
    category: z.enum(DOCUMENT_CATEGORIES).optional(),
    suggestedTarget: z
      .object({
        targetType: z.string().min(1),
        targetId: z.string().min(1),
        label: z.string().optional(),
      })
      .strict()
      .optional(),
    replacementForDocumentId: z.string().optional(),
  })
  .strict();

export const draftSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    draft: z.unknown().optional(),
    selectedCategory: z.enum(DOCUMENT_CATEGORIES).optional(),
    markManual: z.boolean().optional(),
  })
  .strict();

export const rejectSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: z.string().min(1),
  })
  .strict();

export const restoreSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export const linkSchema = z.object({ targetType: z.string().min(1), targetId: z.string().min(1) }).strict();

export const approveSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: z.string().min(1),
    category: z.enum(DOCUMENT_CATEGORIES),
    documentDate: z.string().optional().nullable(),
    reference: z.string().optional().nullable(),
    metadata: z.record(z.unknown()).optional(),
    links: z.array(linkSchema).optional(),
    duplicateOverrideReason: z.string().optional(),
    action: z
      .object({
        type: z.enum([
          "file_only",
          "link_existing_ledger",
          "record_expense",
          "log_payment",
          "save_coi",
          "attach_agreement_document",
          "attach_inspection_file",
          "link_existing_document",
        ]),
        expense: z.record(z.unknown()).optional(),
        payment: z.record(z.unknown()).optional(),
        ledgerType: z.enum(["expense", "payment", "journal_entry"]).optional(),
        ledgerId: z.string().optional(),
        existingDocumentId: z.string().optional(),
        coi: z.record(z.unknown()).optional(),
        agreementId: z.string().optional(),
        inspectionId: z.string().optional(),
        inspectionItemId: z.string().optional(),
      })
      .strict(),
  })
  .strict();

export const fileAccessSchema = z.object({ purpose: z.enum(["preview", "download"]) }).strict();

export const vaultPatchSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    title: z.string().optional(),
    category: z.enum(DOCUMENT_CATEGORIES).optional(),
    documentDate: z.string().optional().nullable(),
    reference: z.string().optional().nullable(),
    metadata: z.record(z.unknown()).optional(),
    addLinks: z.array(linkSchema).optional(),
    removeLinks: z.array(linkSchema.extend({ reason: z.string().min(1) })).optional(),
  })
  .strict();

export const reasonVersionSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    reason: z.string().min(1),
  })
  .strict();

export const replacementSchema = z
  .object({
    fileName: z.string().min(1),
    contentBase64: z.string().min(1),
    contentType: z.string().optional(),
  })
  .strict();

export function parseStrict<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw badRequest(issue?.message ?? "Invalid input");
  }
  return parsed.data;
}
