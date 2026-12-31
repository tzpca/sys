import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { apiError } from "../../errors.js";
import { hashToken } from "../../ids.js";
import { loadVaultConfig } from "./config.js";

export interface FileAccessPayload {
  v: 1;
  kind: "triage" | "vault_version";
  fileId: string;
  versionId?: string;
  userId: string;
  sessionHash: string;
  entityId: string;
  purpose: "preview" | "download";
  exp: number;
  nonce: string;
}

function signingKey(): Buffer {
  const config = loadVaultConfig();
  if (config.signingKey) return config.signingKey;
  if (config.encryptionKey) {
    return Buffer.from(hkdfSync("sha256", config.encryptionKey.bytes, Buffer.alloc(0), "sys-vault-url-signing", 32));
  }
  throw apiError(503, "storage_unavailable", "Document storage is unavailable");
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function issueFileToken(payload: Omit<FileAccessPayload, "v" | "nonce" | "exp"> & { ttlSeconds: number }): {
  token: string;
  expiresAt: string;
} {
  const exp = Math.floor(Date.now() / 1000) + payload.ttlSeconds;
  const body: FileAccessPayload = {
    v: 1,
    kind: payload.kind,
    fileId: payload.fileId,
    versionId: payload.versionId,
    userId: payload.userId,
    sessionHash: payload.sessionHash,
    entityId: payload.entityId,
    purpose: payload.purpose,
    exp,
    nonce: randomBytes(8).toString("hex"),
  };
  const encoded = b64url(JSON.stringify(body));
  const mac = createHmac("sha256", signingKey()).update(encoded).digest();
  return { token: `${encoded}.${b64url(mac)}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyFileToken(token: string): FileAccessPayload {
  const parts = token.split(".");
  if (parts.length !== 2) {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  const [encoded, macPart] = parts;
  let expected: Buffer;
  let actual: Buffer;
  try {
    expected = createHmac("sha256", signingKey()).update(encoded).digest();
    actual = Buffer.from(macPart, "base64url");
  } catch {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  let payload: FileAccessPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as FileAccessPayload;
  } catch {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  if (payload.v !== 1 || (payload.kind !== "triage" && payload.kind !== "vault_version")) {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  if (payload.exp * 1000 < Date.now()) {
    throw apiError(403, "file_access_denied", "File access was denied");
  }
  return payload;
}

export function sessionHashFromCookie(token: string | null): string {
  if (!token) return "";
  return hashToken(token);
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
