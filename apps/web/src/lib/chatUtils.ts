import { ApiError } from "@/lib/api/client";
import type { ChatCitation } from "@/types/chat";
import type {
  DocumentChunkRecord,
  ListDocumentChunksResult,
} from "@/types/documents";

export const MAX_CHAT_MESSAGE_LENGTH = 2000;
export const DEFAULT_CHAT_TOP_K = 5;
export const MAX_CHAT_TOP_K = 20;

export const DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT = 20;
export const MAX_DOCUMENT_CHUNKS_PAGE_LIMIT = 100;

export const INSUFFICIENT_CONTEXT_ANSWER_TEXT =
  "I could not find sufficient information in the uploaded documents to answer that question.";

export type AnswerSegment =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "citation";
      text: string;
      citation: ChatCitation;
    };

const SOURCE_MARKER_REGEX = /\[source\s+(\d+)\]/gi;

function pushTextSegment(segments: AnswerSegment[], text: string): void {
  if (text.length === 0) {
    return;
  }

  const last = segments[segments.length - 1];
  if (last && last.type === "text") {
    last.text += text;
    return;
  }

  segments.push({ type: "text", text });
}

/**
 * Splits an assistant answer into plain-text and verified `[Source N]` citation segments
 * without altering the original answer text or fabricating links for unknown/malformed markers.
 */
export function parseCitationSegments(
  content: string,
  citations: ChatCitation[],
): AnswerSegment[] {
  if (content.length === 0) {
    return [];
  }

  const citationByIndex = new Map<number, ChatCitation>(
    citations.map((citation) => [citation.sourceIndex, citation]),
  );

  const segments: AnswerSegment[] = [];
  let cursor = 0;

  for (const match of content.matchAll(SOURCE_MARKER_REGEX)) {
    const matchIndex = match.index ?? 0;
    const rawToken = match[0];
    const parsedNumber = Number.parseInt(match[1] ?? "", 10);
    const verifiedCitation = citationByIndex.get(parsedNumber);

    if (matchIndex > cursor) {
      pushTextSegment(segments, content.slice(cursor, matchIndex));
    }

    if (verifiedCitation) {
      segments.push({
        type: "citation",
        text: rawToken,
        citation: verifiedCitation,
      });
    } else {
      pushTextSegment(segments, rawToken);
    }

    cursor = matchIndex + rawToken.length;
  }

  if (cursor < content.length) {
    pushTextSegment(segments, content.slice(cursor));
  }

  return segments;
}

/**
 * Calculates the 1-based chunk pagination page for a 0-based `chunkIndex`
 * under `GET /api/documents/:id/chunks` (ordered by `chunk_index ASC`, max limit 100).
 *
 * Assumes contiguous 0-based chunk indexes as produced by `SlidingWindowChunkingService`.
 */
export function calculateChunkPage(
  chunkIndex: number,
  limit: number = DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT,
): number {
  const normalizedLimit =
    Number.isInteger(limit) && limit >= 1
      ? Math.min(limit, MAX_DOCUMENT_CHUNKS_PAGE_LIMIT)
      : DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT;

  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    return 1;
  }

  return Math.floor(chunkIndex / normalizedLimit) + 1;
}

/**
 * Finds the exact retrieved chunk record matching a citation's `chunkId`.
 */
export function findMatchingChunk(
  chunks: DocumentChunkRecord[],
  citation: Pick<ChatCitation, "chunkId">,
): DocumentChunkRecord | null {
  return chunks.find((chunk) => chunk.id === citation.chunkId) ?? null;
}

/**
 * Resolves the exact chunk record for a citation using `calculateChunkPage` first
 * and scanning earlier pages as fallback if chunks are non-contiguous.
 * Never returns a chunk whose ID does not match `citation.chunkId`.
 */
export async function resolveCitationChunk(
  citation: Pick<ChatCitation, "chunkId" | "chunkIndex">,
  fetchPage: (page: number, limit: number) => Promise<ListDocumentChunksResult>,
  limit: number = DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT,
): Promise<DocumentChunkRecord | null> {
  const safeLimit =
    Number.isInteger(limit) && limit >= 1
      ? Math.min(limit, MAX_DOCUMENT_CHUNKS_PAGE_LIMIT)
      : DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT;

  const predictedPage = calculateChunkPage(citation.chunkIndex, safeLimit);
  const firstResult = await fetchPage(predictedPage, safeLimit);
  const directMatch = findMatchingChunk(firstResult.chunks, citation);
  if (directMatch) {
    return directMatch;
  }

  const totalPages = firstResult.pagination.totalPages;
  if (totalPages === 0) {
    return null;
  }

  // Fallback: if chunk_index had gaps, the target chunk sits on an earlier page (<= predictedPage).
  const startFallbackPage = Math.min(predictedPage - 1, totalPages);
  for (let page = startFallbackPage; page >= 1; page -= 1) {
    const result = await fetchPage(page, safeLimit);
    const match = findMatchingChunk(result.chunks, citation);
    if (match) {
      return match;
    }
  }

  // Defensive scan forward if totalPages exceeded predictedPage.
  for (let page = predictedPage + 1; page <= totalPages; page += 1) {
    const result = await fetchPage(page, safeLimit);
    const match = findMatchingChunk(result.chunks, citation);
    if (match) {
      return match;
    }
  }

  return null;
}

/**
 * Maps unknown/API errors into safe user-facing chat error copy without exposing secrets.
 */
export function formatChatError(error: unknown): {
  message: string;
  isUnauthorized: boolean;
} {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 401:
        return {
          message: "Your session has expired. Please sign in again.",
          isUnauthorized: true,
        };
      case 404:
        return {
          message:
            error.code === "CONVERSATION_NOT_FOUND"
              ? "This conversation is no longer available."
              : "The selected document or version could not be found.",
          isUnauthorized: false,
        };
      case 409:
        return {
          message:
            "Another message is still finishing in this conversation. Please wait a moment and try again.",
          isUnauthorized: false,
        };
      case 429:
        return {
          message:
            "You have reached the chat rate limit. Please wait a few seconds before sending another message.",
          isUnauthorized: false,
        };
      case 502:
      case 504:
        return {
          message:
            error.status === 504
              ? "The AI service timed out while generating a response. Please try again."
              : "The AI provider returned an invalid or unavailable response. Please try again.",
          isUnauthorized: false,
        };
      case 0:
        return {
          message: "Network error: unable to reach the ViralLens API server.",
          isUnauthorized: false,
        };
      default:
        return {
          message: error.message || "Chat request failed. Please try again.",
          isUnauthorized: false,
        };
    }
  }

  return {
    message: "An unexpected error occurred while processing your message.",
    isUnauthorized: false,
  };
}
