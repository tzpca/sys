import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OcrAdapter, OcrFile, StructuredProposal } from "../../extensions/ocr.js";
import { loadVaultConfig } from "./config.js";
import { parseFields } from "./field-parser.js";

const require = createRequire(import.meta.url);

async function commandExists(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, ["-v"], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

async function extractPdfText(bytes: Uint8Array): Promise<{ text: string; pageCount: number; encrypted: boolean }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  try {
    const loading = pdfjs.getDocument({
      data: Uint8Array.from(bytes),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const doc = await loading.promise;
    const pageCount = doc.numPages;
    const parts: string[] = [];
    for (let i = 1; i <= pageCount; i += 1) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      parts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    }
    await loading.destroy();
    return { text: parts.join("\n").trim(), pageCount, encrypted: false };
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("password") || message.includes("encrypted")) {
      return { text: "", pageCount: 0, encrypted: true };
    }
    throw error;
  }
}

async function renderPdfPages(bytes: Uint8Array): Promise<Uint8Array[]> {
  const dir = mkdtempSync(join(tmpdir(), "sys-ocr-"));
  const pdfPath = join(dir, "input.pdf");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(pdfPath, bytes);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("pdftoppm", ["-png", "-r", "200", "-f", "1", "-l", "5", pdfPath, join(dir, "page")]);
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("pdftoppm failed"))));
    });
    return readdirSync(dir)
      .filter((name) => name.endsWith(".png"))
      .sort()
      .map((name) => new Uint8Array(readFileSync(join(dir, name))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function ocrImage(bytes: Uint8Array): Promise<{ text: string; confidence: number }> {
  const { createWorker } = require("tesseract.js") as {
    createWorker: (
      langs: string,
      oem: number,
      options: Record<string, unknown>,
    ) => Promise<{
      recognize: (image: Buffer) => Promise<{ data: { text: string; confidence: number } }>;
      terminate: () => Promise<void>;
    }>;
  };
  const config = loadVaultConfig();
  const eng = require("@tesseract.js-data/eng") as { langPath: string; gzip: boolean };
  const worker = await createWorker("eng", 1, {
    langPath: config.ocrLangPath ?? eng.langPath,
    gzip: true,
    cacheMethod: "none",
    logger: () => undefined,
  });
  try {
    const result = await worker.recognize(Buffer.from(bytes));
    return { text: result.data.text ?? "", confidence: Math.max(0, Math.min(1, (result.data.confidence ?? 0) / 100)) };
  } finally {
    await worker.terminate();
  }
}

export class LocalOcrAdapter implements OcrAdapter {
  readonly name = "local";
  readonly version = "1";

  async available(): Promise<{ ok: boolean; reason?: string }> {
    try {
      require.resolve("@tesseract.js-data/eng");
      require.resolve("tesseract.js");
      require.resolve("pdfjs-dist/legacy/build/pdf.mjs");
      return { ok: true };
    } catch {
      return { ok: false, reason: "Local OCR packages are not available" };
    }
  }

  async extractCandidates(file: OcrFile, docHint?: string): Promise<StructuredProposal> {
    if (file.contentType === "application/pdf") {
      const extracted = await extractPdfText(file.bytes);
      if (extracted.encrypted) {
        return { text: "", fields: [], warnings: ["Encrypted PDFs cannot be read automatically; enter details manually."] };
      }
      const compact = extracted.text.replace(/\s+/g, "");
      if (compact.length >= 20) {
        return parseFields(extracted.text, "text", 0.9, docHint);
      }
      if (await commandExists("pdftoppm")) {
        try {
          const pages = await renderPdfPages(file.bytes);
          const texts: string[] = [];
          let confidence = 0;
          for (const page of pages) {
            const ocr = await ocrImage(page);
            texts.push(ocr.text);
            confidence = Math.max(confidence, ocr.confidence);
          }
          const text = texts.join("\n").trim();
          if (text.replace(/\s+/g, "").length >= 8) {
            return parseFields(text, "ocr", confidence || 0.6, docHint);
          }
        } catch {
          // fall through to manual
        }
      }
      return {
        text: extracted.text,
        fields: [],
        warnings: ["Scanned PDF could not be read automatically; enter details manually."],
      };
    }
    const ocr = await ocrImage(file.bytes);
    if (ocr.text.replace(/\s+/g, "").length < 4) {
      return { text: ocr.text, fields: [], warnings: ["No text found; enter details manually."] };
    }
    return parseFields(ocr.text, "ocr", ocr.confidence || 0.6, docHint);
  }
}

export async function inspectPdf(bytes: Uint8Array): Promise<{ pageCount: number; encrypted: boolean }> {
  const extracted = await extractPdfText(bytes);
  return { pageCount: extracted.pageCount, encrypted: extracted.encrypted };
}
