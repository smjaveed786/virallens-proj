import {
  getDocument,
  VerbosityLevel,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import { env } from "../config/env.js";
import type {
  ExtractedPdfPage,
  PdfExtractionResult,
} from "../types/documents.js";
import { AppError } from "../utils/appError.js";
import { hasPdfMagicBytes } from "../utils/pdfValidation.js";

export interface PdfExtractionLimits {
  maxBytes?: number;
  maxPages?: number;
  maxTotalChars?: number;
  timeoutMs?: number;
}

export interface PdfExtractionService {
  extractPages(
    buffer: Buffer,
    limits?: PdfExtractionLimits,
  ): Promise<PdfExtractionResult>;
}

interface PdfTextItemLike {
  str?: unknown;
  hasEOL?: unknown;
}

function reconstructPageText(items: unknown[]): string {
  const parts: string[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== "object") {
      continue;
    }

    const item = rawItem as PdfTextItemLike;
    const str = typeof item.str === "string" ? item.str : "";
    const hasEOL = item.hasEOL === true;

    if (str.length > 0) {
      const prev = parts.length > 0 ? (parts[parts.length - 1] ?? "") : "";
      const needsSpace =
        prev.length > 0 &&
        !prev.endsWith("\n") &&
        !/\s$/.test(prev) &&
        !/^\s/.test(str);
      if (needsSpace) {
        parts.push(" ");
      }
      parts.push(str);
    }

    if (hasEOL) {
      parts.push("\n");
    }
  }

  return parts
    .join("")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .trim();
}

function mapPdfJsError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }

  if (err && typeof err === "object" && "name" in err) {
    const name = String((err as { name: unknown }).name);
    if (name === "PasswordException") {
      return new AppError(
        422,
        "PDF_PASSWORD_PROTECTED",
        "Password-protected PDFs are not supported",
      );
    }

    if (
      name === "InvalidPDFException" ||
      name === "MissingPDFException" ||
      name === "FormatError" ||
      name === "UnexpectedResponseException"
    ) {
      return new AppError(
        422,
        "INVALID_PDF_CONTENT",
        "The PDF file is malformed or corrupted and cannot be parsed",
      );
    }
  }

  return new AppError(
    422,
    "PDF_EXTRACTION_FAILED",
    "Failed to extract text from the PDF document",
  );
}

export class PdfJsExtractionService implements PdfExtractionService {
  async extractPages(
    buffer: Buffer,
    limits: PdfExtractionLimits = {},
  ): Promise<PdfExtractionResult> {
    const maxBytes = limits.maxBytes ?? env.MAX_PDF_UPLOAD_BYTES;
    const maxPages = limits.maxPages ?? env.MAX_PDF_PAGES;
    const maxTotalChars = limits.maxTotalChars ?? env.MAX_EXTRACTED_TEXT_CHARS;
    const timeoutMs = limits.timeoutMs ?? env.PDF_EXTRACTION_TIMEOUT_MS;

    if (buffer.byteLength === 0) {
      throw new AppError(422, "EMPTY_PDF", "PDF file is empty");
    }

    if (buffer.byteLength > maxBytes) {
      throw new AppError(
        413,
        "FILE_TOO_LARGE",
        `PDF size exceeds the ${Math.floor(maxBytes / (1024 * 1024))} MB limit`,
      );
    }

    if (!hasPdfMagicBytes(buffer)) {
      throw new AppError(
        422,
        "INVALID_PDF_CONTENT",
        "File does not have a valid PDF signature",
      );
    }

    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pdfDocument: PDFDocumentProxy | null = null;

    // Copy into a clean Uint8Array view for PDF.js without network/eval access.
    const loadingTask: PDFDocumentLoadingTask = getDocument({
      data: new Uint8Array(buffer),
      verbosity: VerbosityLevel.ERRORS,
      useWorkerFetch: false,
      useSystemFonts: false,
      disableFontFace: true,
    });

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        void loadingTask.destroy().catch(() => {});
        reject(
          new AppError(
            504,
            "PDF_EXTRACTION_TIMEOUT",
            `PDF text extraction exceeded the ${timeoutMs}ms timeout`,
          ),
        );
      }, timeoutMs);
    });

    const extractionWork = (async (): Promise<PdfExtractionResult> => {
      pdfDocument = await loadingTask.promise;

      if (timedOut) {
        throw new AppError(
          504,
          "PDF_EXTRACTION_TIMEOUT",
          `PDF text extraction exceeded the ${timeoutMs}ms timeout`,
        );
      }

      const totalPages = pdfDocument.numPages;
      if (totalPages <= 0) {
        throw new AppError(422, "EMPTY_PDF", "PDF contains zero pages");
      }

      if (totalPages > maxPages) {
        throw new AppError(
          422,
          "PDF_PAGE_LIMIT_EXCEEDED",
          `PDF has ${totalPages} pages, exceeding the maximum limit of ${maxPages} pages`,
        );
      }

      const pages: ExtractedPdfPage[] = [];
      let totalCharacters = 0;

      for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
        if (timedOut) {
          throw new AppError(
            504,
            "PDF_EXTRACTION_TIMEOUT",
            `PDF text extraction exceeded the ${timeoutMs}ms timeout`,
          );
        }

        const page = await pdfDocument.getPage(pageNumber);
        try {
          const textContent = await page.getTextContent();
          const text = reconstructPageText(textContent.items);
          const characterCount = text.length;

          totalCharacters += characterCount;
          if (totalCharacters > maxTotalChars) {
            throw new AppError(
              422,
              "PDF_TEXT_LIMIT_EXCEEDED",
              `Extracted text exceeds the ${maxTotalChars} character safety limit`,
            );
          }

          pages.push({
            pageNumber,
            text,
            characterCount,
          });
        } finally {
          page.cleanup(true);
        }
      }

      if (totalCharacters === 0) {
        throw new AppError(
          422,
          "PDF_NO_EXTRACTABLE_TEXT",
          "No extractable text found in PDF. Scanned or image-only PDFs require OCR, which is not implemented.",
        );
      }

      return {
        totalPages,
        totalCharacters,
        pages,
      };
    })();

    try {
      return await Promise.race([extractionWork, timeoutPromise]);
    } catch (error) {
      // Prevent unhandled rejection if timeout fired before extractionWork rejected.
      void extractionWork.catch(() => {});
      throw mapPdfJsError(error);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      if (pdfDocument) {
        await (pdfDocument as PDFDocumentProxy).cleanup(false).catch(() => {});
      }
      await loadingTask.destroy().catch(() => {});
    }
  }
}

export const defaultPdfExtractionService: PdfExtractionService =
  new PdfJsExtractionService();
