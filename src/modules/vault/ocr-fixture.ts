import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OcrAdapter, OcrFile, StructuredProposal } from "../../extensions/ocr.js";
import { loadVaultConfig } from "./config.js";
import { parseFields } from "./field-parser.js";

interface FixtureRecord {
  text?: string;
  suggestedCategory?: string;
  fields?: StructuredProposal["fields"];
  warnings?: string[];
  fail?: boolean;
  timeout?: boolean;
  delayMs?: number;
  manual?: boolean;
}

export class FixtureOcrAdapter implements OcrAdapter {
  readonly name = "fixture";
  readonly version = "1";

  async available(): Promise<{ ok: boolean; reason?: string }> {
    return { ok: true };
  }

  async extractCandidates(file: OcrFile, docHint?: string): Promise<StructuredProposal> {
    const sha = createHash("sha256").update(file.bytes).digest("hex");
    const dir = loadVaultConfig().ocrFixtureDir;
    let fixture: FixtureRecord | null = null;
    if (dir) {
      const path = join(dir, `${sha}.json`);
      if (existsSync(path)) {
        fixture = JSON.parse(readFileSync(path, "utf8")) as FixtureRecord;
      }
    }
    if (fixture?.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, fixture!.delayMs));
    }
    if (fixture?.timeout) {
      await new Promise((resolve) => setTimeout(resolve, loadVaultConfig().ocrTimeoutMs + 50));
    }
    if (fixture?.fail) {
      throw new Error("fixture extraction failed");
    }
    if (fixture?.manual) {
      return { text: "", fields: [], warnings: ["Enter details manually."] };
    }
    if (fixture) {
      return {
        text: fixture.text ?? "",
        suggestedCategory: fixture.suggestedCategory,
        fields: fixture.fields ?? [],
        warnings: fixture.warnings ?? [],
      };
    }
    const asText = Buffer.from(file.bytes).toString("utf8");
    if (file.contentType === "application/pdf" && asText.includes("%PDF-")) {
      const extracted = asText.replace(/[^\x09\x0a\x0d\x20-\x7e]/g, " ");
      return parseFields(extracted, "text", 0.9, docHint);
    }
    return parseFields(asText, "ocr", 0.8, docHint);
  }
}

export class NoneOcrAdapter implements OcrAdapter {
  readonly name = "none";
  readonly version = "1";
  async available(): Promise<{ ok: boolean; reason?: string }> {
    return { ok: false, reason: "OCR is disabled" };
  }
  async extractCandidates(): Promise<StructuredProposal> {
    return { text: "", fields: [], warnings: ["OCR is disabled; enter details manually."] };
  }
}
