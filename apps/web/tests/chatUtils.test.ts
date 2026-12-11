import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError } from "@/lib/api/client";
import {
  calculateChunkPage,
  DEFAULT_CHAT_TOP_K,
  DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT,
  findMatchingChunk,
  formatChatError,
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_CHAT_TOP_K,
  MAX_DOCUMENT_CHUNKS_PAGE_LIMIT,
  parseCitationSegments,
  resolveCitationChunk,
} from "@/lib/chatUtils";
import type { ChatCitation } from "@/types/chat";
import type {
  DocumentChunkRecord,
  ListDocumentChunksResult,
} from "@/types/documents";

function makeCitation(sourceIndex: number, chunkIndex = sourceIndex - 1): ChatCitation {
  return {
    sourceIndex,
    chunkId: `chunk-${sourceIndex}`,
    documentId: "doc-1",
    documentVersionId: "ver-1",
    documentTitle: "Helios Architecture",
    fileName: "helios.pdf",
    pageNumber: sourceIndex,
    chunkIndex,
    similarity: 0.92,
  };
}

describe("Chat utilities and citation parsing", () => {
  it("exposes backend-aligned chat and chunk pagination constants", () => {
    assert.equal(MAX_CHAT_MESSAGE_LENGTH, 2000);
    assert.equal(DEFAULT_CHAT_TOP_K, 5);
    assert.equal(MAX_CHAT_TOP_K, 20);
    assert.equal(DEFAULT_DOCUMENT_CHUNKS_PAGE_LIMIT, 20);
    assert.equal(MAX_DOCUMENT_CHUNKS_PAGE_LIMIT, 100);
  });

  it("returns an empty array for empty content", () => {
    assert.deepEqual(parseCitationSegments("", [makeCitation(1)]), []);
  });

  it("preserves ordinary text when no citations are present", () => {
    const content = "This response has plain text only, with [brackets] and numbers [1].";
    const segments = parseCitationSegments(content, [makeCitation(1)]);
    assert.deepEqual(segments, [{ type: "text", text: content }]);
    assert.equal(segments.map((s) => s.text).join(""), content);
  });

  it("parses valid, multiple, and repeated citations while preserving exact text order", () => {
    const c1 = makeCitation(1);
    const c2 = makeCitation(2);
    const content =
      "Orbit is 540 km [Source 1]. Thermal shield handles 1420 K [Source 2] and repeats [source 1].";

    const segments = parseCitationSegments(content, [c1, c2]);

    assert.deepEqual(segments, [
      { type: "text", text: "Orbit is 540 km " },
      { type: "citation", text: "[Source 1]", citation: c1 },
      { type: "text", text: ". Thermal shield handles 1420 K " },
      { type: "citation", text: "[Source 2]", citation: c2 },
      { type: "text", text: " and repeats " },
      { type: "citation", text: "[source 1]", citation: c1 },
      { type: "text", text: "." },
    ]);
    assert.equal(segments.map((s) => s.text).join(""), content);
  });

  it("keeps unknown source numbers and malformed markers as plain text without fabricating citations", () => {
    const c1 = makeCitation(1);
    const content =
      "Verified [Source 1], unknown [Source 99], zero [Source 0], malformed [Source 1, 2], [Source abc], [Source].";

    const segments = parseCitationSegments(content, [c1]);

    assert.deepEqual(segments, [
      { type: "text", text: "Verified " },
      { type: "citation", text: "[Source 1]", citation: c1 },
      {
        type: "text",
        text: ", unknown [Source 99], zero [Source 0], malformed [Source 1, 2], [Source abc], [Source].",
      },
    ]);
    assert.equal(segments.map((s) => s.text).join(""), content);
  });

  it("calculates 1-based chunk pages and resolves matching chunks by chunkId", () => {
    assert.equal(calculateChunkPage(0, 20), 1);
    assert.equal(calculateChunkPage(19, 20), 1);
    assert.equal(calculateChunkPage(20, 20), 2);
    assert.equal(calculateChunkPage(45, 20), 3);
    assert.equal(calculateChunkPage(105, 200), 2); // clamps limit to MAX_DOCUMENT_CHUNKS_PAGE_LIMIT (100)
    assert.equal(calculateChunkPage(-5, 20), 1);

    const chunks: DocumentChunkRecord[] = [
      {
        id: "chunk-1",
        documentId: "doc-1",
        documentVersionId: "ver-1",
        chunkIndex: 0,
        pageNumber: 1,
        content: "Excerpt one",
        tokenCount: 2,
        metadata: {},
        createdAt: "2026-12-11T00:00:00.000Z",
      },
      {
        id: "chunk-2",
        documentId: "doc-1",
        documentVersionId: "ver-1",
        chunkIndex: 1,
        pageNumber: 2,
        content: "Excerpt two",
        tokenCount: 2,
        metadata: {},
        createdAt: "2026-12-11T00:00:00.000Z",
      },
    ];

    assert.equal(findMatchingChunk(chunks, makeCitation(2))?.content, "Excerpt two");
    assert.equal(findMatchingChunk(chunks, makeCitation(99)), null);
  });

  it("resolves citation chunks via fallback pagination and never returns an unrelated chunk", async () => {
    const pagesVisited: number[] = [];
    const targetChunk: DocumentChunkRecord = {
      id: "chunk-sparse",
      documentId: "doc-1",
      documentVersionId: "ver-1",
      chunkIndex: 25,
      pageNumber: 3,
      content: "Exact sparse excerpt",
      tokenCount: 3,
      metadata: {},
      createdAt: "2026-12-11T00:00:00.000Z",
    };

    const pageMap: Record<number, DocumentChunkRecord[]> = {
      1: [targetChunk],
      2: [
        {
          ...targetChunk,
          id: "chunk-other",
          chunkIndex: 26,
          content: "Wrong chunk",
        },
      ],
    };

    const fetchPage = async (
      page: number,
      limit: number,
    ): Promise<ListDocumentChunksResult> => {
      pagesVisited.push(page);
      return {
        documentId: "doc-1",
        versionId: "ver-1",
        chunks: pageMap[page] ?? [],
        pagination: {
          page,
          limit,
          total: 22,
          totalPages: 2,
          hasNextPage: page < 2,
          hasPreviousPage: page > 1,
        },
      };
    };

    const matched = await resolveCitationChunk(
      { chunkId: "chunk-sparse", chunkIndex: 25 },
      fetchPage,
      20,
    );
    assert.equal(matched?.id, "chunk-sparse");
    assert.equal(matched?.content, "Exact sparse excerpt");
    assert.deepEqual(pagesVisited, [2, 1]);

    const missing = await resolveCitationChunk(
      { chunkId: "chunk-nonexistent", chunkIndex: 25 },
      fetchPage,
      20,
    );
    assert.equal(missing, null);
  });

  it("maps chat HTTP errors safely without leaking raw secrets", () => {
    assert.equal(formatChatError(new ApiError(401, "UNAUTHORIZED", "bad")).isUnauthorized, true);
    assert.match(formatChatError(new ApiError(404, "CONVERSATION_NOT_FOUND", "x")).message, /no longer available/i);
    assert.match(formatChatError(new ApiError(409, "CONVERSATION_BUSY", "x")).message, /wait a moment/i);
    assert.match(formatChatError(new ApiError(429, "RATE_LIMIT_EXCEEDED", "x")).message, /rate limit/i);
    assert.match(formatChatError(new ApiError(502, "CHAT_PROVIDER_ERROR", "x")).message, /AI provider/i);
    assert.match(formatChatError(new ApiError(504, "CHAT_TIMEOUT", "x")).message, /timed out/i);
    assert.match(formatChatError(new ApiError(0, "NETWORK_ERROR", "x")).message, /Network error/i);
  });
});
