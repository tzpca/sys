import type { OcrField, StructuredProposal } from "../../extensions/ocr.js";
import { DOCUMENT_CATEGORIES } from "./config.js";

const MONTHS: Record<string, string> = {
  jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
  apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
  aug: "08", august: "08", sep: "09", sept: "09", september: "09",
  oct: "10", october: "10", nov: "11", november: "11", dec: "12", december: "12",
};

function pad(value: string | number): string {
  return String(value).padStart(2, "0");
}

function isoDate(year: string, month: string, day: string): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseDates(text: string): string[] {
  const found: string[] = [];
  const iso = text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g);
  for (const match of iso) {
    const value = isoDate(match[1], match[2], match[3]);
    if (value) found.push(value);
  }
  const mdy = text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g);
  for (const match of mdy) {
    const value = isoDate(match[3], match[1], match[2]);
    if (value) found.push(value);
  }
  const dMonY = text.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(20\d{2})\b/g);
  for (const match of dMonY) {
    const month = MONTHS[match[2].toLowerCase()];
    if (!month) continue;
    const value = isoDate(match[3], month, match[1]);
    if (value) found.push(value);
  }
  const monDY = text.matchAll(/\b([A-Za-z]{3,9})\s+(\d{1,2}),\s+(20\d{2})\b/g);
  for (const match of monDY) {
    const month = MONTHS[match[1].toLowerCase()];
    if (!month) continue;
    const value = isoDate(match[3], month, match[2]);
    if (value) found.push(value);
  }
  return [...new Set(found)];
}

export function parseAmount(text: string): { amountCents: number; currency: string } | null {
  const match = text.match(/\b(CAD|USD)\s*\$?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})|[0-9]+\.[0-9]{2})\b/i)
    ?? text.match(/\$\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})|[0-9]+\.[0-9]{2})/);
  if (!match) return null;
  const currency = match[2] ? match[1].toUpperCase() : "CAD";
  const raw = (match[2] ?? match[1]).replaceAll(",", "");
  const [major, frac = "00"] = raw.split(".");
  const centsBig = BigInt(major) * 100n + BigInt(frac.padEnd(2, "0").slice(0, 2));
  if (centsBig <= 0n || centsBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const cents = Number(centsBig);
  return { amountCents: cents, currency: currency === "USD" || currency === "CAD" ? currency : "CAD" };
}

function firstMatch(text: string, pattern: RegExp): string | null {
  const match = text.match(pattern);
  return match?.[1]?.trim() ?? null;
}

export function suggestCategory(text: string, hint?: string): string | undefined {
  if (hint && (DOCUMENT_CATEGORIES as readonly string[]).includes(hint)) return hint;
  const lower = text.toLowerCase();
  if (/\b(certificate of insurance|coi|policy number)\b/.test(lower)) return "coi";
  if (/\b(cheque|check)\b/.test(lower) && /\b(pay|amount|dollars)\b/.test(lower)) return "cheque";
  if (/\b(invoice|inv[- ]?\d)/.test(lower)) return "vendor_invoice";
  if (/\breceipt\b/.test(lower)) return "receipt";
  if (/\b(bank statement|statement period)\b/.test(lower)) return "bank_statement";
  if (/\b(lease|tenancy|landlord)\b/.test(lower)) return "lease";
  if (/\b(inspection|work order|maintenance)\b/.test(lower)) return "inspection_maintenance";
  return undefined;
}

export function parseFields(text: string, source: "text" | "ocr", baseConfidence: number, hint?: string): StructuredProposal {
  const fields: OcrField[] = [];
  const dates = parseDates(text);
  const amount = parseAmount(text);
  const category = suggestCategory(text, hint);
  if (category) fields.push({ name: "category", value: category, confidence: baseConfidence, source });
  if (dates[0]) fields.push({ name: "documentDate", value: dates[0], confidence: dates.length > 2 ? baseConfidence - 0.2 : baseConfidence, source });
  if (amount) {
    fields.push({ name: "amountCents", value: String(amount.amountCents), confidence: baseConfidence, source });
    fields.push({ name: "currency", value: amount.currency, confidence: baseConfidence, source });
  }
  const cheque = firstMatch(text, /\b(?:cheque|check)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9-]{3,})/i);
  const invoice = firstMatch(text, /\b(?:invoice|inv)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9-]{3,})/i);
  const policy = firstMatch(text, /\bpolicy\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9-]{3,})/i);
  if (cheque) fields.push({ name: "reference", value: cheque, confidence: baseConfidence, source });
  else if (invoice) fields.push({ name: "reference", value: invoice, confidence: baseConfidence, source });
  else if (policy) fields.push({ name: "reference", value: policy, confidence: baseConfidence, source });
  const insurer = firstMatch(text, /\binsurer\s*[:\-]\s*([A-Za-z0-9 .,&'-]{3,60})/i)
    ?? firstMatch(text, /\binsurance company\s*[:\-]\s*([A-Za-z0-9 .,&'-]{3,60})/i);
  if (insurer) fields.push({ name: "insurer", value: insurer, confidence: baseConfidence - 0.1, source });
  if (policy) fields.push({ name: "policyNumber", value: policy, confidence: baseConfidence, source });
  const expiry = firstMatch(text, /\b(?:expir(?:y|es|ation)|valid until)\s*[:\-]?\s*([A-Za-z0-9,\/ -]{6,20})/i);
  if (expiry) {
    const parsed = parseDates(expiry)[0] ?? parseDates(text).at(-1);
    if (parsed) fields.push({ name: "coiExpiry", value: parsed, confidence: baseConfidence - 0.1, source });
  }
  const leaseStart = firstMatch(text, /\b(?:lease start|commencement|start date)\s*[:\-]?\s*([A-Za-z0-9,\/ -]{6,20})/i);
  const leaseEnd = firstMatch(text, /\b(?:lease end|end date|expires)\s*[:\-]?\s*([A-Za-z0-9,\/ -]{6,20})/i);
  if (leaseStart) {
    const parsed = parseDates(leaseStart)[0];
    if (parsed) fields.push({ name: "leaseStart", value: parsed, confidence: baseConfidence - 0.1, source });
  }
  if (leaseEnd) {
    const parsed = parseDates(leaseEnd)[0];
    if (parsed) fields.push({ name: "leaseEnd", value: parsed, confidence: baseConfidence - 0.1, source });
  }
  const party = firstMatch(text, /\b(?:tenant|vendor|payee|insured|bill to)\s*[:\-]\s*([A-Za-z0-9 .,&'-]{3,60})/i);
  if (party) fields.push({ name: "partyName", value: party, confidence: baseConfidence - 0.15, source });
  const property = firstMatch(text, /\b(?:property|building|unit|suite)\s*[:\-]\s*([A-Za-z0-9 .,&'-]{2,60})/i);
  if (property) fields.push({ name: "propertyRef", value: property, confidence: baseConfidence - 0.15, source });
  return {
    text,
    suggestedCategory: category,
    fields,
    warnings: text.trim().length < 20 ? ["Little or no text was extracted"] : [],
  };
}
