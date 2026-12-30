/** Phase 4 extension slot: OCR extraction adapter. */
export interface OcrExtension {
  readonly phase: 4;
  extract(documentId: string): Promise<unknown>;
}

export const ocrExtension: OcrExtension | null = null;
