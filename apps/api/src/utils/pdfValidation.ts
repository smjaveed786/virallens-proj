import { createHash } from "node:crypto";
import path from "node:path";
import { env } from "../config/env.js";
import { AppError } from "./appError.js";

const PDF_MAGIC_HEADER = "%PDF-";
const ALLOWED_MIME_TYPE = "application/pdf";

export interface ValidatedPdfMetadata {
  sanitizedFileName: string;
  title: string;
  mimeType: "application/pdf";
  fileSizeBytes: number;
  fileHash: string;
}

export function sanitizeFileName(rawName: string): string {
  const baseName = path.win32.basename(path.posix.basename(rawName)).trim();
  const cleaned = baseName
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "document.pdf";
  }

  const withExtension = cleaned.toLowerCase().endsWith(".pdf")
    ? cleaned
    : `${cleaned}.pdf`;

  return withExtension.slice(0, 200);
}

export function deriveDocumentTitle(
  requestedTitle: string | undefined,
  sanitizedFileName: string,
): string {
  const trimmed = requestedTitle?.trim();
  if (trimmed && trimmed.length > 0) {
    return trimmed.slice(0, 200);
  }

  const withoutExt = sanitizedFileName.replace(/\.pdf$/i, "").trim();
  return withoutExt.length > 0 ? withoutExt : "Untitled Document";
}

export function hasPdfMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < PDF_MAGIC_HEADER.length) {
    return false;
  }

  return buffer.subarray(0, PDF_MAGIC_HEADER.length).toString("ascii") === PDF_MAGIC_HEADER;
}

export function validatePdfUpload(input: {
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
  title?: string;
  maxBytes?: number;
}): ValidatedPdfMetadata {
  const maxBytes = input.maxBytes ?? env.MAX_PDF_UPLOAD_BYTES;
  const actualByteLength = input.buffer.byteLength;

  if (actualByteLength === 0 || input.sizeBytes <= 0) {
    throw new AppError(400, "EMPTY_FILE", "Uploaded PDF file cannot be empty");
  }

  if (actualByteLength > maxBytes || input.sizeBytes > maxBytes) {
    throw new AppError(
      413,
      "FILE_TOO_LARGE",
      `File size exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB maximum limit`,
    );
  }

  if (input.mimeType.trim().toLowerCase() !== ALLOWED_MIME_TYPE) {
    throw new AppError(
      400,
      "INVALID_FILE_TYPE",
      "Only application/pdf files are allowed",
    );
  }

  const sanitizedFileName = sanitizeFileName(input.originalName);
  if (!hasPdfMagicBytes(input.buffer)) {
    throw new AppError(
      400,
      "INVALID_PDF_SIGNATURE",
      "Uploaded file does not have a valid PDF signature (%PDF-)",
    );
  }

  const fileHash = createHash("sha256").update(input.buffer).digest("hex");

  return {
    sanitizedFileName,
    title: deriveDocumentTitle(input.title, sanitizedFileName),
    mimeType: ALLOWED_MIME_TYPE,
    fileSizeBytes: actualByteLength,
    fileHash,
  };
}
