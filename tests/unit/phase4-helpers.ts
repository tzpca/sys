import { deflateSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { json } from "./helpers.js";

export function textUpload(overrides: Record<string, unknown> = {}) {
  const text = String(overrides.text ?? "Sample document");
  const { text: _ignored, ...rest } = overrides;
  return {
    fileName: "sample.txt",
    mimeType: "text/plain",
    contentBase64: Buffer.from(text, "utf8").toString("base64"),
    category: "other",
    title: "Sample document",
    ...rest,
  };
}

export async function uploadDocument(app: FastifyInstance, body: Record<string, unknown>) {
  return json(app, "POST", "/api/v1/documents", body);
}

export function chequeText(): string {
  return ["Payer: Example Logistics Inc", "Date: 2026-02-03", "Amount: 1250.00", "Cheque No: CHQ-3001", "Memo: February rent"].join("\n");
}

export function receiptText(): string {
  return ["Vendor: Example Power", "Date: 2026-02-12", "Total: 180.00", "Tax: 23.40", "Category: utilities"].join("\n");
}

export function leaseText(): string {
  return [
    "Start: 2026-01-01",
    "Expiry: 2026-12-31",
    "Notice: 60",
    "Insurer: Example Mutual",
    "Policy: POL-300",
    "Rent: 1250.00",
  ].join("\n");
}

export function pngWithText(text: string): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]));
  const textChunk = chunk("tEXt", Buffer.concat([Buffer.from("Comment", "latin1"), Buffer.from([0]), Buffer.from(text, "latin1")]));
  const idat = chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0])));
  const iend = chunk("IEND", Buffer.alloc(0));
  return Buffer.concat([signature, ihdr, textChunk, idat, iend]);
}

export function pdfWithText(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${escapePdf(text)}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let body = "%PDF-1.1\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(body.length);
    body += object;
  }
  const xrefStart = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

export function pdfWithFlateText(text: string): Buffer {
  const stream = deflateSync(Buffer.from(`BT (${escapePdf(text)}) Tj ET`, "latin1"));
  const header = `%PDF-1.1\n1 0 obj << /Length ${stream.length} /Filter /FlateDecode >> stream\n`;
  return Buffer.concat([Buffer.from(header, "latin1"), stream, Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1")]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapePdf(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}
