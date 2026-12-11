import { env } from "../config/env.js";
import type {
  PdfExtractionResult,
  TextChunkDraft,
} from "../types/documents.js";
import { AppError } from "../utils/appError.js";

export interface ChunkingOptions {
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface TextChunkingService {
  chunkPages(
    extraction: PdfExtractionResult,
    options?: ChunkingOptions,
  ): TextChunkDraft[];
}

function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function findSplitEnd(
  text: string,
  start: number,
  maxEnd: number,
): number {
  if (maxEnd >= text.length) {
    return text.length;
  }

  const minBreak = start + Math.max(1, Math.floor((maxEnd - start) * 0.5));

  // Prefer paragraph break, newline, sentence boundary, then whitespace; never exceed maxEnd.
  if (maxEnd - 2 >= minBreak) {
    const paragraphBreak = text.lastIndexOf("\n\n", maxEnd - 2);
    if (paragraphBreak >= minBreak) {
      return paragraphBreak + 2;
    }
  }

  if (maxEnd - 1 >= minBreak) {
    const lineBreak = text.lastIndexOf("\n", maxEnd - 1);
    if (lineBreak >= minBreak) {
      return lineBreak + 1;
    }
  }

  for (let i = maxEnd - 1; i >= minBreak; i -= 1) {
    const ch = text[i];
    const prev = text[i - 1];
    if (
      ch === " " &&
      (prev === "." || prev === "!" || prev === "?")
    ) {
      return i + 1;
    }
  }

  for (let i = maxEnd - 1; i >= minBreak; i -= 1) {
    const ch = text[i];
    if (ch !== undefined && /\s/.test(ch)) {
      return i + 1;
    }
  }

  return maxEnd;
}

function splitPageIntoChunks(
  pageNumber: number,
  rawText: string,
  chunkSize: number,
  chunkOverlap: number,
  startingChunkIndex: number,
): TextChunkDraft[] {
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  if (normalized.length === 0) {
    return [];
  }

  const chunks: TextChunkDraft[] = [];
  let start = 0;
  let nextIndex = startingChunkIndex;

  while (start < normalized.length) {
    // Skip leading whitespace at the start of a window without emitting empty chunks.
    while (start < normalized.length && /\s/.test(normalized[start] ?? "")) {
      start += 1;
    }
    if (start >= normalized.length) {
      break;
    }

    const maxEnd = Math.min(start + chunkSize, normalized.length);
    const splitEnd = findSplitEnd(normalized, start, maxEnd);
    const rawSlice = normalized.slice(start, splitEnd);
    const slice = rawSlice.trim();

    // Anchor overlap to the end of non-whitespace content so trailing newlines/spaces
    // don't consume the overlap window.
    const trailingWsLength = rawSlice.length - rawSlice.trimEnd().length;
    const contentEnd = Math.max(start + 1, splitEnd - trailingWsLength);

    if (slice.length > 0) {
      chunks.push({
        chunkIndex: nextIndex,
        pageNumber,
        content: slice,
        characterCount: slice.length,
        tokenCount: estimateTokenCount(slice),
        metadata: {
          charStart: start,
          charEnd: contentEnd,
          chunkSize,
          chunkOverlap,
        },
      });
      nextIndex += 1;
    }

    if (splitEnd >= normalized.length) {
      break;
    }

    let nextStart = contentEnd - chunkOverlap;
    if (chunkOverlap > 0 && nextStart > start && nextStart < contentEnd) {
      // Align overlap start to a word boundary when possible without losing all overlap.
      const alignedLimit = Math.min(
        contentEnd,
        nextStart + Math.max(1, Math.floor(chunkOverlap * 0.5)),
      );
      let candidate = nextStart;
      while (
        candidate < alignedLimit &&
        candidate > start &&
        !/\s/.test(normalized[candidate - 1] ?? "")
      ) {
        candidate += 1;
      }
      if (candidate < alignedLimit) {
        nextStart = candidate;
      }
    }

    // Guarantee forward progress to avoid infinite loops on long unbroken tokens.
    if (nextStart <= start) {
      nextStart = splitEnd;
    }

    start = nextStart;
  }

  return chunks;
}

export class SlidingWindowChunkingService implements TextChunkingService {
  chunkPages(
    extraction: PdfExtractionResult,
    options: ChunkingOptions = {},
  ): TextChunkDraft[] {
    const chunkSize = options.chunkSize ?? env.CHUNK_SIZE_CHARS;
    const chunkOverlap = options.chunkOverlap ?? env.CHUNK_OVERLAP_CHARS;

    if (!Number.isInteger(chunkSize) || chunkSize < 1) {
      throw new AppError(
        400,
        "INVALID_CHUNKING_CONFIG",
        "chunkSize must be a positive integer",
      );
    }

    if (
      !Number.isInteger(chunkOverlap) ||
      chunkOverlap < 0 ||
      chunkOverlap >= chunkSize
    ) {
      throw new AppError(
        400,
        "INVALID_CHUNKING_CONFIG",
        "chunkOverlap must be a non-negative integer smaller than chunkSize",
      );
    }

    const sortedPages = [...extraction.pages].sort(
      (a, b) => a.pageNumber - b.pageNumber,
    );

    const allChunks: TextChunkDraft[] = [];
    for (const page of sortedPages) {
      if (page.pageNumber < 1) {
        continue;
      }

      const pageChunks = splitPageIntoChunks(
        page.pageNumber,
        page.text,
        chunkSize,
        chunkOverlap,
        allChunks.length,
      );
      allChunks.push(...pageChunks);
    }

    return allChunks;
  }
}

export const defaultTextChunkingService: TextChunkingService =
  new SlidingWindowChunkingService();
