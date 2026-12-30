import type { OcrAdapter } from "./adapter.js";
import { LocalHeuristicOcrAdapter } from "./local.js";

export type { OcrAdapter, OcrExtractInput, OcrExtractResult, DocumentCategory, ReviewAction } from "./adapter.js";
export { DOCUMENT_CATEGORIES, REVIEW_ACTIONS } from "./adapter.js";
export { LocalHeuristicOcrAdapter, extractText, moneyToCents } from "./local.js";

export function createOcrAdapter(env: NodeJS.ProcessEnv = process.env, override?: OcrAdapter): OcrAdapter {
  if (override) {
    return override;
  }
  const driver = (env.SYS_OCR_DRIVER ?? "local").trim().toLowerCase() || "local";
  if (driver !== "local") {
    throw new Error(`Unknown SYS_OCR_DRIVER: ${driver}`);
  }
  return new LocalHeuristicOcrAdapter();
}
