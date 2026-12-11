export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENT_TITLE_LENGTH = 200;

/**
 * Validates a user-selected file against ViralLens's PDF-only and 10 MB upload rules.
 * Returns a safe user-facing error message or `null` when valid.
 */
export function validatePdfFile(file: File): string | null {
  const lowerName = file.name.trim().toLowerCase();
  const isPdfMime = file.type === "application/pdf" || file.type === "";
  const hasPdfExtension = lowerName.endsWith(".pdf");

  if (!hasPdfExtension || !isPdfMime) {
    return "Only PDF files (.pdf) are supported.";
  }

  if (file.size <= 0) {
    return "The selected PDF file is empty.";
  }

  if (file.size > MAX_PDF_UPLOAD_BYTES) {
    return `File exceeds the 10 MB upload limit (${formatFileSize(file.size)}).`;
  }

  return null;
}

/**
 * Formats a byte count into a human-readable string (e.g. "420 KB", "2.4 MB").
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Formats an ISO timestamp into a concise localized date label.
 */
export function formatDocumentDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return "Unknown date";
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}
