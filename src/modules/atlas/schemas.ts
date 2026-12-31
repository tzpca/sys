import { z } from "zod";
import { SPACE_TYPES } from "../assets/schemas.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const atlasQuerySchema = z
  .object({
    portfolioId: z.string().optional(),
    holdingEntityId: z.string().optional(),
    assetId: z.string().optional(),
    spaceType: z.string().optional(),
    occupancy: z.string().optional(),
    q: z.string().optional(),
    bbox: z.string().optional(),
    asOf: isoDate.optional(),
    limit: z.union([z.string(), z.number()]).optional(),
    offset: z.union([z.string(), z.number()]).optional(),
  })
  .strict();

export const locateQuerySchema = z
  .object({
    type: z.enum(["asset", "space", "party", "agreement"]),
    id: z.string().min(1),
    asOf: isoDate.optional(),
  })
  .strict();

export const locationBodySchema = z
  .object({
    pin: z.unknown().optional().nullable(),
    boundary: z.unknown().optional().nullable(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

export const geometryBodySchema = z
  .object({
    geometry: z.unknown().optional().nullable(),
    floorplanGeometry: z.unknown().optional().nullable(),
    floorplanId: z.string().optional().nullable(),
    areaSqFt: z.number().int().nonnegative().optional().nullable(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

const successorSchema = z
  .object({
    code: z.string().min(1),
    name: z.string().min(1),
    spaceType: z.enum(SPACE_TYPES).optional(),
    isExclusive: z.boolean().optional(),
    areaSqFt: z.number().int().nonnegative().optional().nullable(),
    geometry: z.unknown().optional().nullable(),
  })
  .strict();

export const splitPreviewSchema = z
  .object({
    successors: z.array(successorSchema).min(2).max(20).optional(),
    childAssignments: z
      .array(z.object({ childSpaceId: z.string(), successorIndex: z.number().int().nonnegative() }).strict())
      .optional(),
    commonAreaRemainderSqFt: z.number().int().nonnegative().optional(),
    occupancyResolution: z.enum(["none", "continue"]).optional(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

export const splitBodySchema = z
  .object({
    successors: z.array(successorSchema).min(2).max(20),
    childAssignments: z
      .array(z.object({ childSpaceId: z.string(), successorIndex: z.number().int().nonnegative() }).strict())
      .optional(),
    commonAreaRemainderSqFt: z.number().int().nonnegative().optional(),
    occupancyResolution: z.enum(["none", "continue"]).optional(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

export const mergeBodySchema = z
  .object({
    sourceSpaceIds: z.array(z.string().min(1)).min(2).max(20),
    successor: successorSchema,
    occupancyResolution: z.enum(["none", "continue"]).optional(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

export const floorplanCreateSchema = z
  .object({
    assetId: z.string().min(1),
    spaceId: z.string().optional().nullable(),
    name: z.string().min(1),
    fileName: z.string().min(1),
    contentBase64: z.string().min(1),
    overlayBounds: z.unknown().optional(),
    rotationDeg: z.number().int().optional(),
    opacity: z.number().optional(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
  })
  .strict();

export const floorplanVersionSchema = z
  .object({
    fileName: z.string().min(1),
    contentBase64: z.string().min(1),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
  })
  .strict();

export const floorplanOverlaySchema = z
  .object({
    overlayBounds: z.unknown().optional(),
    rotationDeg: z.number().int().optional(),
    opacity: z.number().optional(),
    expectedVersions: z.record(z.number().int().nonnegative()).optional(),
    effectiveDate: isoDate.optional(),
    reason: z.string().optional(),
  })
  .strict();

export const floorplanListQuerySchema = z.object({ assetId: z.string().min(1) }).strict();
