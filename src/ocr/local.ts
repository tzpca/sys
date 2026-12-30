import { inflateSync } from "node:zlib";
import type { DocumentCategory, OcrAdapter, OcrExtractInput, OcrExtractResult, ReviewAction } from "./adapter.js";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export class LocalHeuristicOcrAdapter implements OcrAdapter {
  readonly name = "local-heuristic";

  extract(input: OcrExtractInput): OcrExtractResult {
    const rawText = extractText(input.bytes, input.mimeType);
    const fields = parseFields(rawText, input.category);
    const suggestedAction = input.targetAction ?? suggestAction(input.category, rawText, fields);
    const confidence = scoreConfidence(rawText, fields, input.mimeType);
    return { rawText, fields, suggestedAction, confidence };
  }
}

export function extractText(bytes: Uint8Array, mimeType: string): string {
  const buffer = Buffer.from(bytes);
  if (mimeType === "text/plain") {
    return buffer.toString("utf8");
  }
  if (mimeType === "application/pdf") {
    return extractPdfText(buffer);
  }
  if (mimeType === "image/png") {
    return extractPngText(buffer);
  }
  return "";
}

export function moneyToCents(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.,-]/g, "").replace(/,/g, "");
  const match = cleaned.match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) {
    return null;
  }
  const sign = match[1] === "-" ? -1 : 1;
  const major = Number.parseInt(match[2], 10);
  const fraction = (match[3] ?? "").padEnd(2, "0");
  const minor = fraction === "" ? 0 : Number.parseInt(fraction, 10);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) {
    return null;
  }
  return sign * (major * 100 + minor);
}

function extractPdfText(buffer: Buffer): string {
  const source = buffer.toString("latin1");
  const chunks: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(source))) {
    const headerStart = Math.max(0, match.index - 400);
    const header = source.slice(headerStart, match.index);
    let payload = Buffer.from(match[1], "latin1");
    if (payload.length >= 2 && payload[payload.length - 1] === 0x0a) {
      payload = payload.subarray(0, payload[payload.length - 1] === 0x0a && payload[payload.length - 2] === 0x0d ? payload.length - 2 : payload.length - 1);
    }
    if (/\/FlateDecode/.test(header)) {
      try {
        payload = inflateSync(payload);
      } catch {
        continue;
      }
    }
    chunks.push(extractPdfOperators(payload.toString("latin1")));
  }
  if (chunks.length === 0) {
    chunks.push(extractPdfOperators(source));
  }
  return chunks.join("\n").trim();
}

function extractPdfOperators(content: string): string {
  const parts: string[] = [];
  const tj = /\((?:\\.|[^\\)])*\)\s*Tj/g;
  let match: RegExpExecArray | null;
  while ((match = tj.exec(content))) {
    parts.push(decodePdfLiteral(match[0].replace(/\s*Tj$/, "")));
  }
  const hexTj = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((match = hexTj.exec(content))) {
    parts.push(decodePdfHex(match[1]));
  }
  const arrays = /\[(.*?)\]\s*TJ/gs;
  while ((match = arrays.exec(content))) {
    const inner = match[1];
    const literals = inner.match(/\((?:\\.|[^\\)])*\)/g) ?? [];
    for (const literal of literals) {
      parts.push(decodePdfLiteral(literal));
    }
    const hexes = inner.match(/<([0-9A-Fa-f\s]+)>/g) ?? [];
    for (const hex of hexes) {
      parts.push(decodePdfHex(hex.slice(1, -1)));
    }
  }
  return parts.join("\n");
}

function decodePdfLiteral(literal: string): string {
  const inner = literal.startsWith("(") ? literal.slice(1, -1) : literal;
  return inner.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_all, token: string) => {
    if (token === "n") return "\n";
    if (token === "r") return "\r";
    if (token === "t") return "\t";
    if (token === "b") return "\b";
    if (token === "f") return "\f";
    if (token === "(" || token === ")" || token === "\\") return token;
    return String.fromCharCode(Number.parseInt(token, 8));
  });
}

function decodePdfHex(hex: string): string {
  const compact = hex.replace(/\s+/g, "");
  const even = compact.length % 2 === 0 ? compact : `${compact}0`;
  return Buffer.from(even, "hex").toString("latin1");
}

function extractPngText(buffer: Buffer): string {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    return "";
  }
  const lines: string[] = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("latin1");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) {
      break;
    }
    const data = buffer.subarray(dataStart, dataEnd);
    if (type === "tEXt") {
      const split = data.indexOf(0);
      if (split >= 0) {
        const keyword = data.subarray(0, split).toString("latin1");
        const text = data.subarray(split + 1).toString("latin1");
        lines.push(`${keyword}: ${text}`, text);
      }
    } else if (type === "zTXt") {
      const split = data.indexOf(0);
      if (split >= 0 && split + 2 <= data.length) {
        const keyword = data.subarray(0, split).toString("latin1");
        try {
          const text = inflateSync(data.subarray(split + 2)).toString("latin1");
          lines.push(`${keyword}: ${text}`, text);
        } catch {
          // ignore corrupt compressed text
        }
      }
    } else if (type === "iTXt") {
      const parsed = parseItxt(data);
      if (parsed) {
        lines.push(`${parsed.keyword}: ${parsed.text}`, parsed.text);
      }
    }
    if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  return lines.join("\n");
}

function parseItxt(data: Buffer): { keyword: string; text: string } | null {
  const keywordEnd = data.indexOf(0);
  if (keywordEnd < 0 || keywordEnd + 3 >= data.length) {
    return null;
  }
  const keyword = data.subarray(0, keywordEnd).toString("latin1");
  const compressed = data[keywordEnd + 1] === 1;
  let cursor = keywordEnd + 3;
  const languageEnd = data.indexOf(0, cursor);
  if (languageEnd < 0) {
    return null;
  }
  cursor = languageEnd + 1;
  const translatedEnd = data.indexOf(0, cursor);
  if (translatedEnd < 0) {
    return null;
  }
  const payload = data.subarray(translatedEnd + 1);
  try {
    const text = compressed ? inflateSync(payload).toString("utf8") : payload.toString("utf8");
    return { keyword, text };
  } catch {
    return null;
  }
}

function parseFields(rawText: string, category: DocumentCategory): Record<string, unknown> {
  const labels = collectLabels(rawText);
  if (category === "cheque") {
    return compact({
      payer: labels.payer ?? labels.from ?? null,
      date: parseDate(labels.date ?? labels.received ?? null),
      amountCents: parseMoney(labels.amount ?? labels.total ?? null),
      chequeNumber: labels["cheque no"] ?? labels["cheque number"] ?? labels["check no"] ?? labels.reference ?? null,
      memo: labels.memo ?? labels.reference ?? null,
    });
  }
  if (category === "receipt" || category === "invoice") {
    return compact({
      vendorName: labels.vendor ?? labels.from ?? labels.merchant ?? null,
      date: parseDate(labels.date ?? null),
      totalCents: parseMoney(labels.total ?? labels.amount ?? null),
      taxCents: parseMoney(labels.tax ?? null),
      categoryHint: labels.category ?? labels["category hint"] ?? null,
    });
  }
  if (category === "lease" || category === "coi") {
    return compact({
      startDate: parseDate(labels.start ?? labels["start date"] ?? null),
      expiryDate: parseDate(labels.expiry ?? labels.expires ?? labels["expiry date"] ?? labels.end ?? null),
      noticeDays: parseIntLabel(labels.notice ?? labels["notice days"] ?? labels["renewal notice"] ?? null),
      insurerName: labels.insurer ?? null,
      policyNumber: labels.policy ?? labels["policy ref"] ?? labels["policy number"] ?? null,
      monthlyRentCents: parseMoney(labels.rent ?? labels["monthly rent"] ?? null),
    });
  }
  return compact({
    payer: labels.payer ?? null,
    vendorName: labels.vendor ?? null,
    date: parseDate(labels.date ?? null),
    amountCents: parseMoney(labels.amount ?? labels.total ?? null),
    totalCents: parseMoney(labels.total ?? labels.amount ?? null),
    taxCents: parseMoney(labels.tax ?? null),
    chequeNumber: labels["cheque no"] ?? null,
    memo: labels.memo ?? null,
    insurerName: labels.insurer ?? null,
    policyNumber: labels.policy ?? null,
    startDate: parseDate(labels.start ?? null),
    expiryDate: parseDate(labels.expiry ?? labels.expires ?? null),
    noticeDays: parseIntLabel(labels.notice ?? null),
    monthlyRentCents: parseMoney(labels.rent ?? null),
    categoryHint: labels.category ?? null,
  });
}

function collectLabels(rawText: string): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const line of rawText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z][A-Za-z0-9 /_-]{0,40})\s*:\s*(.+?)\s*$/);
    if (!match) {
      continue;
    }
    labels[match[1].trim().toLowerCase()] = match[2].trim();
  }
  return labels;
}

function parseMoney(value: string | null): number | null {
  if (!value) {
    return null;
  }
  return moneyToCents(value);
}

function parseDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const iso = value.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) {
    return iso[1];
  }
  const slash = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slash) {
    const month = slash[1].padStart(2, "0");
    const day = slash[2].padStart(2, "0");
    return `${slash[3]}-${month}-${day}`;
  }
  return null;
}

function parseIntLabel(value: string | null): number | null {
  if (!value) {
    return null;
  }
  const match = value.match(/-?\d+/);
  if (!match) {
    return null;
  }
  const parsed = Number.parseInt(match[0], 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function compact(fields: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null && value !== undefined && value !== "") {
      result[key] = value;
    }
  }
  return result;
}

function suggestAction(category: DocumentCategory, rawText: string, fields: Record<string, unknown>): ReviewAction {
  if (category === "cheque") {
    return "post_payment";
  }
  if (category === "receipt" || category === "invoice") {
    return "create_expense";
  }
  if (category === "lease" || category === "coi") {
    return "update_lease_coi";
  }
  const haystack = rawText.toLowerCase();
  if (fields.payer || fields.chequeNumber || haystack.includes("cheque") || haystack.includes("payer:")) {
    return "post_payment";
  }
  if (fields.insurerName || fields.policyNumber || fields.startDate || haystack.includes("insurer:")) {
    return "update_lease_coi";
  }
  return "create_expense";
}

function scoreConfidence(rawText: string, fields: Record<string, unknown>, mimeType: string): number {
  const count = Object.keys(fields).length;
  if (!rawText.trim() && (mimeType.startsWith("image/") || mimeType === "application/pdf")) {
    return 0.1;
  }
  if (count === 0) {
    return rawText.trim() ? 0.25 : 0.1;
  }
  return Math.min(0.95, 0.4 + count * 0.1);
}
