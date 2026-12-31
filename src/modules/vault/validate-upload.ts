import { apiError, badRequest } from "../../errors.js";
import { detectRasterImage, isRejectedSignature, looksLikePdf } from "./file-detect.js";
import { inspectPdf } from "./ocr-local.js";
import { loadVaultConfig } from "./config.js";

export interface ValidatedUpload {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
  pageCount: number | null;
  width: number | null;
  height: number | null;
}

export function sanitizeFilename(name: string): string {
  const base = name.replaceAll("\\", "/").split("/").pop() ?? "upload";
  const cleaned = base.replace(/[\u0000-\u001f]/g, "").replace(/^\.+/, "").slice(0, 150);
  return cleaned.length > 0 ? cleaned : "upload";
}

export function decodeBase64(value: string): Uint8Array {
  try {
    return Uint8Array.from(Buffer.from(value, "base64"));
  } catch {
    throw badRequest("contentBase64 is invalid");
  }
}

export async function validateUpload(input: {
  fileName: string;
  contentBase64: string;
  declaredType?: string;
}): Promise<ValidatedUpload> {
  const config = loadVaultConfig();
  const bytes = decodeBase64(input.contentBase64);
  if (bytes.byteLength === 0) {
    throw apiError(400, "unsupported_file_type", "Empty files are not accepted");
  }
  if (bytes.byteLength > config.maxUploadBytes) {
    throw apiError(400, "file_too_large", "Files must be 10 MiB or smaller");
  }
  if (isRejectedSignature(bytes) && !looksLikePdf(bytes) && !detectRasterImage(bytes)) {
    throw apiError(400, "unsupported_file_type", "This file type is not accepted");
  }
  const image = detectRasterImage(bytes);
  if (image) {
    if (input.declaredType && input.declaredType !== image.contentType) {
      throw apiError(400, "unsupported_file_type", "Declared type does not match the file signature");
    }
    if (image.width < 1 || image.height < 1 || image.width > 10000 || image.height > 10000) {
      throw apiError(400, "file_too_large", "Image dimensions must be at most 10000 by 10000 pixels");
    }
    return {
      bytes,
      contentType: image.contentType,
      fileName: sanitizeFilename(input.fileName),
      pageCount: null,
      width: image.width,
      height: image.height,
    };
  }
  if (looksLikePdf(bytes)) {
    if (input.declaredType && input.declaredType !== "application/pdf") {
      throw apiError(400, "unsupported_file_type", "Declared type does not match the file signature");
    }
    const pdf = await inspectPdf(bytes);
    if (pdf.encrypted) {
      throw apiError(400, "unsupported_file_type", "Encrypted PDFs are not accepted");
    }
    if (pdf.pageCount > 50) {
      throw apiError(400, "file_too_large", "PDFs must have 50 pages or fewer");
    }
    return {
      bytes,
      contentType: "application/pdf",
      fileName: sanitizeFilename(input.fileName),
      pageCount: pdf.pageCount,
      width: null,
      height: null,
    };
  }
  throw apiError(400, "unsupported_file_type", "Files must be PDF, PNG, JPEG, or WebP");
}
