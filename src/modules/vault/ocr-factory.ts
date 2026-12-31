import type { OcrAdapter } from "../../extensions/ocr.js";
import { loadVaultConfig } from "./config.js";
import { FixtureOcrAdapter, NoneOcrAdapter } from "./ocr-fixture.js";
import { LocalOcrAdapter } from "./ocr-local.js";

let override: OcrAdapter | null = null;

export function setOcrAdapterForTests(adapter: OcrAdapter | null): void {
  override = adapter;
}

export function getOcrAdapter(): OcrAdapter {
  if (override) return override;
  const config = loadVaultConfig();
  if (config.ocrAdapter === "fixture") return new FixtureOcrAdapter();
  if (config.ocrAdapter === "none") return new NoneOcrAdapter();
  return new LocalOcrAdapter();
}
