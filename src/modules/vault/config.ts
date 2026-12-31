import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { defaultVaultDir, projectRoot, webDistDir } from "../../paths.js";

export const DOCUMENT_CATEGORIES = [
  "cheque",
  "receipt",
  "vendor_invoice",
  "bank_statement",
  "lease",
  "coi",
  "inspection_maintenance",
  "correspondence",
  "other",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const FINANCIAL_CATEGORIES = new Set<DocumentCategory>([
  "cheque",
  "receipt",
  "vendor_invoice",
  "bank_statement",
]);

export const ACCEPTED_CONTENT_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"] as const;

export interface VaultKey {
  id: string;
  bytes: Buffer;
}

export interface VaultRuntimeConfig {
  vaultDir: string;
  maxUploadBytes: number;
  urlTtlSeconds: number;
  ocrAdapter: "local" | "fixture" | "none";
  ocrTimeoutMs: number;
  ocrLangPath: string | null;
  ocrFixtureDir: string | null;
  alertThresholds: number[];
  encryptionKey: VaultKey | null;
  previousKeys: VaultKey[];
  signingKey: Buffer | null;
  storageAvailable: boolean;
  storageReason: string | null;
}

function decodeKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  try {
    const bytes = Buffer.from(raw.trim(), "base64");
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

function readKeyFile(path: string | undefined): Buffer | null {
  if (!path) return null;
  try {
    return decodeKey(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function keyIdFor(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 8);
}

function parsePrevious(raw: string | undefined): VaultKey[] {
  if (!raw) return [];
  const keys: VaultKey[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [id, b64] = trimmed.split(":");
    const bytes = decodeKey(b64);
    if (bytes) {
      keys.push({ id: id || keyIdFor(bytes), bytes });
    }
  }
  return keys;
}

function vaultDirUnsafe(dir: string): boolean {
  const resolved = resolve(dir);
  const roots = [
    resolve(webDistDir()),
    resolve(projectRoot(), "public"),
    resolve(projectRoot(), "web"),
  ];
  return roots.some((root) => resolved === root || resolved.startsWith(root + sep));
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function loadVaultConfig(): VaultRuntimeConfig {
  const vaultDir = resolve(process.env.SYS_VAULT_DIR?.trim() || defaultVaultDir());
  const encryptionBytes =
    decodeKey(process.env.SYS_VAULT_ENCRYPTION_KEY) ?? readKeyFile(process.env.SYS_VAULT_ENCRYPTION_KEY_FILE);
  const previousKeys = [
    ...parsePrevious(process.env.SYS_VAULT_PREVIOUS_KEYS),
    ...parsePrevious(
      process.env.SYS_VAULT_PREVIOUS_KEYS_FILE
        ? (() => {
            try {
              return readFileSync(process.env.SYS_VAULT_PREVIOUS_KEYS_FILE, "utf8");
            } catch {
              return "";
            }
          })()
        : undefined,
    ),
  ];
  const signingBytes =
    decodeKey(process.env.SYS_VAULT_SIGNING_KEY) ?? readKeyFile(process.env.SYS_VAULT_SIGNING_KEY_FILE);
  const adapterRaw = (process.env.SYS_OCR_ADAPTER ?? "local").trim().toLowerCase();
  let ocrAdapter: VaultRuntimeConfig["ocrAdapter"] = "local";
  if (adapterRaw === "fixture" || adapterRaw === "none" || adapterRaw === "local") {
    ocrAdapter = adapterRaw;
  } else {
    ocrAdapter = "none";
    console.error("Unknown SYS_OCR_ADAPTER; OCR is disabled");
  }
  const ttl = Math.min(300, intEnv("SYS_VAULT_URL_TTL_SECONDS", 120));
  const thresholds = (process.env.SYS_ALERT_THRESHOLDS ?? "30,14,7,0")
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((value) => Number.isInteger(value) && value >= 0);
  let storageAvailable = true;
  let storageReason: string | null = null;
  if (!encryptionBytes) {
    storageAvailable = false;
    storageReason = "Vault encryption key is not configured";
  } else if (vaultDirUnsafe(vaultDir)) {
    storageAvailable = false;
    storageReason = "Vault directory is inside a public static path";
    console.error("Vault directory is inside a public static path; storage is unavailable");
  } else {
    try {
      mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
      const stat = statSync(vaultDir);
      if (!stat.isDirectory()) {
        storageAvailable = false;
        storageReason = "Vault directory is not usable";
      }
    } catch {
      storageAvailable = false;
      storageReason = "Vault directory could not be created";
    }
  }
  return {
    vaultDir,
    maxUploadBytes: intEnv("SYS_VAULT_MAX_UPLOAD_BYTES", 10 * 1024 * 1024),
    urlTtlSeconds: ttl,
    ocrAdapter,
    ocrTimeoutMs: intEnv("SYS_OCR_TIMEOUT_MS", 60000),
    ocrLangPath: process.env.SYS_OCR_LANG_PATH?.trim() || null,
    ocrFixtureDir: process.env.SYS_OCR_FIXTURE_DIR?.trim() || null,
    alertThresholds: thresholds.length > 0 ? thresholds.sort((a, b) => b - a) : [30, 14, 7, 0],
    encryptionKey: encryptionBytes ? { id: keyIdFor(encryptionBytes), bytes: encryptionBytes } : null,
    previousKeys,
    signingKey: signingBytes,
    storageAvailable,
    storageReason,
  };
}

export function sensitivityFor(category: string | null | undefined): "financial" | "general" {
  if (category && FINANCIAL_CATEGORIES.has(category as DocumentCategory)) {
    return "financial";
  }
  return "general";
}

export function isDocumentCategory(value: string): value is DocumentCategory {
  return (DOCUMENT_CATEGORIES as readonly string[]).includes(value);
}

export function vaultFileExists(path: string): boolean {
  return existsSync(path);
}
