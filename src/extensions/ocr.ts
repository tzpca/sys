/** Phase 4 OCR extraction adapter. */
export interface OcrField {
  name: string;
  value: string;
  confidence: number;
  source: "text" | "ocr";
}

export interface StructuredProposal {
  text: string;
  suggestedCategory?: string;
  fields: OcrField[];
  warnings: string[];
}

export interface OcrFile {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
}

export interface OcrAdapter {
  readonly name: string;
  readonly version: string;
  available(): Promise<{ ok: boolean; reason?: string }>;
  extractCandidates(file: OcrFile, docHint?: string): Promise<StructuredProposal>;
}

export type OcrExtension = OcrAdapter;

export async function createOcrAdapter(): Promise<OcrAdapter> {
  const { getOcrAdapter } = await import("../modules/vault/ocr-factory.js");
  return getOcrAdapter();
}
