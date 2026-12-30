import { randomUUID } from "node:crypto";
import { ApiError, badRequest } from "./errors.js";
import { DOCUMENT_CATEGORIES, REVIEW_ACTIONS, type DocumentCategory, type ReviewAction } from "../ocr/adapter.js";

export const ALLOWED_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain"] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export const DOCUMENT_TARGET_TYPES = ["entity", "property", "space", "lease", "payment", "expense"] as const;
export type DocumentTargetType = (typeof DOCUMENT_TARGET_TYPES)[number];

export const REVIEW_STATUSES = ["pending", "confirmed", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_BODY_LIMIT = 16 * 1024 * 1024;

const MIME_EXT: Record<AllowedMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};


export function unsupportedMedia(message: string): ApiError {
  return new ApiError(415, "unsupported_media_type", message);
}

export function payloadTooLarge(message: string): ApiError {
  return new ApiError(413, "payload_too_large", message);
}

export function requireCategory(value: unknown): DocumentCategory {
  if (typeof value !== "string" || !DOCUMENT_CATEGORIES.includes(value as DocumentCategory)) {
    throw badRequest(`category must be one of: ${DOCUMENT_CATEGORIES.join(", ")}`);
  }
  return value as DocumentCategory;
}

export function requireMimeType(value: unknown): AllowedMimeType {
  if (typeof value !== "string" || !ALLOWED_MIME_TYPES.includes(value as AllowedMimeType)) {
    throw unsupportedMedia(`mimeType must be one of: ${ALLOWED_MIME_TYPES.join(", ")}`);
  }
  return value as AllowedMimeType;
}

export function requireTargetType(value: unknown): DocumentTargetType {
  if (typeof value !== "string" || !DOCUMENT_TARGET_TYPES.includes(value as DocumentTargetType)) {
    throw badRequest(`targetType must be one of: ${DOCUMENT_TARGET_TYPES.join(", ")}`);
  }
  return value as DocumentTargetType;
}

export function requireReviewAction(value: unknown, field = "action"): ReviewAction {
  if (typeof value !== "string" || !REVIEW_ACTIONS.includes(value as ReviewAction)) {
    throw badRequest(`${field} must be one of: ${REVIEW_ACTIONS.join(", ")}`);
  }
  return value as ReviewAction;
}

export function optionalReviewAction(value: unknown): ReviewAction | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return requireReviewAction(value, "targetAction");
}

export function decodeBase64(value: unknown): Buffer {
  if (typeof value !== "string" || value.length === 0) {
    throw badRequest("contentBase64 must be a non-empty base64 string");
  }
  if (!isStrictBase64(value)) {
    throw badRequest("contentBase64 must be strict base64");
  }
  const estimated = Math.floor((value.length * 3) / 4);
  if (estimated > MAX_DOCUMENT_BYTES + 2) {
    throw payloadTooLarge("Decoded file exceeds the 10 MB size cap");
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.length === 0) {
    throw badRequest("contentBase64 must decode to a non-empty file");
  }
  if (decoded.length > MAX_DOCUMENT_BYTES) {
    throw payloadTooLarge("Decoded file exceeds the 10 MB size cap");
  }
  return decoded;
}

function isStrictBase64(value: string): boolean {
  if (value.length % 4 !== 0) {
    return false;
  }
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const end = value.length - padding;
  for (let i = 0; i < end; i += 1) {
    const code = value.charCodeAt(i);
    const ok =
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 43 ||
      code === 47;
    if (!ok) {
      return false;
    }
  }
  for (let i = end; i < value.length; i += 1) {
    if (value.charCodeAt(i) !== 61) {
      return false;
    }
  }
  return true;
}

export function newStorageKey(mimeType: AllowedMimeType, now = new Date()): string {
  const year = String(now.getUTCFullYear()).padStart(4, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}/${month}/${randomUUID()}.${MIME_EXT[mimeType]}`;
}

export function sanitizeDownloadFilename(name: string): string {
  const cleaned = name.replace(/["\r\n\\/]/g, "_").trim();
  return cleaned === "" ? "document" : cleaned;
}

export function matchesSearch(haystacks: Array<string | null | undefined>, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") {
    return true;
  }
  return haystacks.some((value) => (value ?? "").toLowerCase().includes(needle));
}

export function requireNonNegativeCents(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || !Number.isSafeInteger(value) || value < 0) {
    throw badRequest(`${field} must be an integer amount in minor units greater than or equal to 0`);
  }
  return value;
}
