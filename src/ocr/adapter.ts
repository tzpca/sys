export const DOCUMENT_CATEGORIES = ["cheque", "lease", "receipt", "invoice", "coi", "other"] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const REVIEW_ACTIONS = ["post_payment", "create_expense", "update_lease_coi"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export interface OcrExtractInput {
  bytes: Uint8Array;
  mimeType: string;
  category: DocumentCategory;
  targetAction?: ReviewAction;
}

export interface OcrExtractResult {
  rawText: string;
  fields: Record<string, unknown>;
  suggestedAction: ReviewAction;
  confidence: number;
}

export interface OcrAdapter {
  readonly name: string;
  extract(input: OcrExtractInput): Promise<OcrExtractResult> | OcrExtractResult;
}
