import { z } from "zod";

export const SPACE_TYPES = [
  "residential",
  "commercial",
  "industrial",
  "land",
  "parking",
  "storage",
] as const;

export const assetSchema = z.object({
  holdingEntityId: z.string().min(1),
  name: z.string().min(1),
  address: z.string().optional().nullable(),
  assetClass: z.string().min(1),
  currency: z.string().optional(),
  notes: z.string().optional().nullable(),
  status: z.string().optional(),
});

export const spaceSchema = z.object({
  assetId: z.string().min(1),
  parentSpaceId: z.string().optional().nullable(),
  code: z.string().min(1),
  name: z.string().min(1),
  spaceType: z.enum(SPACE_TYPES),
  areaSqFt: z.number().int().nonnegative().optional().nullable(),
  isExclusive: z.boolean().optional(),
  status: z.enum(["active", "retired"]).optional(),
  effectiveFrom: z.string().min(1),
  effectiveTo: z.string().optional().nullable(),
  geometryGeoJson: z.unknown().optional().nullable(),
  floorplanOverlayJson: z.unknown().optional().nullable(),
});
