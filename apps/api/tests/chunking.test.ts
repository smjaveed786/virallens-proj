import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import {
  SupabaseDocumentsRepository,
  type CreateDocumentRecordInput,
  type CreateDocumentVersionRecordInput,
  type DocumentsRepository,
  type UserScopedDbClient,
} from "../src/repositories/documents.repository.js";
import { SlidingWindowChunkingService } from "../src/services/chunking.service.js";
import { createDocumentsService } from "../src/services/documents.service.js";
import type { PdfExtractionService } from "../src/services/pdfExtraction.service.js";
import type {
  StorageService,
  UploadPdfObjectInput,
} from "../src/services/storage.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  DocumentChunkRecord,
  DocumentExtractionResult,
  DocumentRecord,
  DocumentVersionRecord,
  ListDocumentChunksResult,
  PdfExtractionResult,
} from "../src/types/documents.js";
import { AppError } from "../src/utils/appError.js";

function buildPdfBuffer(pageTexts: string[]): Buffer {
  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "",
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  const pageObjectIds: number[] = [];
  let nextId = 4;

  for (const text of pageTexts) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjectIds.push(pageId);

    const trimmed = text.trim();
    let streamBody = "q Q";
    if (trimmed.length > 0) {
      const lines: string[] = [];
      for (let i = 0; i < trimmed.length; i += 60) {
        const segment = trimmed
          .slice(i, i + 60)
          .replace(/\\/g, "\\\\")
          .replace(/\(/g, "\\(")
          .replace(/\)/g, "\\)");
        lines.push(
          i === 0
            ? `BT /F1 12 Tf 40 740 Td (${segment}) Tj`
            : `0 -16 Td (${segment}) Tj`,
        );
      }
      streamBody = `${lines.join(" ")} ET`;
    }

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, "ascii")} >>\nstream\n${streamBody}\nendstream\nendobj\n`,
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds
    .map((id) => `${id} 0 R`)
    .join(" ")}] /Count ${pageObjectIds.length} >>\nendobj\n`;

  let output = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(output, "ascii"));
    output += obj;
  }
  const xrefOffset = Buffer.byteLength(output, "ascii");
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    output += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(output, "ascii");
}

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(
  options: Omit<CreateAppOptions, "enableRequestLogging"> = {},
): Promise<TestServer> {
  const app = createApp({
    enableRequestLogging: false,
    enableRateLimiting: false,
    ...options,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });

  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function createChunkHarness() {
  const objects = new Map<string, UploadPdfObjectInput>();
  const documents = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersionRecord>();
  const chunksByVersion = new Map<
    string,
    Array<DocumentChunkRecord & { userId: string }>
  >();

  const storageService: StorageService = {
    async uploadPdf(input) {
      objects.set(input.storagePath, input);
    },
    async downloadObject(storagePath) {
      const found = objects.get(storagePath);
      if (!found) {
        throw new AppError(
          404,
          "STORAGE_OBJECT_NOT_FOUND",
          "Stored PDF object was not found",
        );
      }
      return found.buffer;
    },
    async removeObject(storagePath) {
      objects.delete(storagePath);
    },
    async removeObjects(paths) {
      for (const p of paths) {
        objects.delete(p);
      }
    },
    async createSignedDownloadUrl(input) {
      return {
        signedUrl: `https://storage.local.test/${encodeURIComponent(input.storagePath)}`,
      };
    },
  };

  const repository: DocumentsRepository = {
    async ensureProfileExists() {
      return;
    },
    async createDocument(
      auth: AuthenticatedUser,
      input: CreateDocumentRecordInput,
    ) {
      const now = new Date().toISOString();
      const doc: DocumentRecord = {
        id: input.id,
        userId: auth.userId,
        title: input.title,
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
        storagePath: input.storagePath,
        status: "pending",
        currentVersionId: null,
        createdAt: now,
        updatedAt: now,
      };
      documents.set(doc.id, doc);
      return doc;
    },
    async createDocumentVersion(
      auth: AuthenticatedUser,
      input: CreateDocumentVersionRecordInput,
    ) {
      const now = new Date().toISOString();
      const ver: DocumentVersionRecord = {
        id: input.id,
        documentId: input.documentId,
        userId: auth.userId,
        versionNumber: input.versionNumber,
        storagePath: input.storagePath,
        fileHash: input.fileHash,
        fileSizeBytes: input.fileSizeBytes,
        pageCount: null,
        status: "pending",
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      versions.set(ver.id, ver);
      return ver;
    },
    async setCurrentVersion(auth, input) {
      const existing = documents.get(input.documentId);
      if (!existing || existing.userId !== auth.userId) {
        throw new AppError(404, "NOT_FOUND", "Document not found");
      }
      const updated: DocumentRecord = {
        ...existing,
        currentVersionId: input.versionId,
      };
      documents.set(updated.id, updated);
      return updated;
    },
    async listDocuments() {
      return { documents: [], total: 0 };
    },
    async findDocumentWithVersions(auth, documentId) {
      const doc = documents.get(documentId);
      if (!doc || doc.userId !== auth.userId) {
        return null;
      }
      const docVersions = Array.from(versions.values())
        .filter((v) => v.documentId === documentId && v.userId === auth.userId)
        .sort((a, b) => b.versionNumber - a.versionNumber);
      return { document: doc, versions: docVersions };
    },
    async updateExtractionStatus(auth, input) {
      const existingDoc = documents.get(input.documentId);
      if (existingDoc && existingDoc.userId === auth.userId) {
        documents.set(input.documentId, {
          ...existingDoc,
          status: input.status,
        });
      }
      const existingVer = versions.get(input.versionId);
      if (existingVer && existingVer.userId === auth.userId) {
        versions.set(input.versionId, {
          ...existingVer,
          status: input.status,
          ...(input.pageCount !== undefined
            ? { pageCount: input.pageCount }
            : {}),
          ...(input.errorMessage !== undefined
            ? { errorMessage: input.errorMessage }
            : {}),
        });
      }
    },
    async markDocumentFailed(auth, documentId) {
      const existing = documents.get(documentId);
      if (existing && existing.userId === auth.userId) {
        documents.set(documentId, { ...existing, status: "failed" });
      }
    },
    async deleteDocument(auth, documentId) {
      const existing = documents.get(documentId);
      if (existing && existing.userId === auth.userId) {
        documents.delete(documentId);
      }
    },
    async replaceVersionChunks(auth, input) {
      const now = new Date().toISOString();
      const seenIndexes = new Set<number>();
      const rows = input.chunks.map((chunk) => {
        if (seenIndexes.has(chunk.chunkIndex)) {
          throw new Error("Duplicate chunk_index in batch");
        }
        seenIndexes.add(chunk.chunkIndex);
        return {
          id: randomUUID(),
          documentId: input.documentId,
          documentVersionId: input.versionId,
          userId: auth.userId,
          chunkIndex: chunk.chunkIndex,
          pageNumber: chunk.pageNumber,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          metadata: chunk.metadata,
          createdAt: now,
        };
      });
      chunksByVersion.set(input.versionId, rows);
      return rows.length;
    },
    async listVersionChunks(auth, input) {
      const all = (chunksByVersion.get(input.versionId) ?? [])
        .filter(
          (c) =>
            c.documentId === input.documentId &&
            c.documentVersionId === input.versionId &&
            c.userId === auth.userId,
        )
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .map(({ userId: _omit, ...rest }) => rest);

      const start = (input.page - 1) * input.limit;
      return {
        chunks: all.slice(start, start + input.limit),
        total: all.length,
      };
    },
    async listVersionChunksForEmbedding(auth, input) {
      return (chunksByVersion.get(input.versionId) ?? [])
        .filter(
          (c) =>
            c.documentId === input.documentId &&
            c.documentVersionId === input.versionId &&
            c.userId === auth.userId,
        )
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .map((c) => ({
          id: c.id,
          documentId: c.documentId,
          documentVersionId: c.documentVersionId,
          chunkIndex: c.chunkIndex,
          content: c.content,
          embeddingModel: null,
          embeddedAt: null,
          hasEmbedding: false,
        }));
    },
    async updateVersionChunkEmbeddings(_auth, input) {
      return { updatedCount: input.updates.length };
    },
  };

  return {
    objects,
    documents,
    versions,
    chunksByVersion,
    storageService,
    repository,
  };
}

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";

const aliceAuth: AuthenticatedUser = {
  userId: ALICE_ID,
  email: "alice@virallens.ai",
  fullName: "Alice",
  role: "authenticated",
  accessToken: "token-alice",
};

const multiUserVerifier: TokenVerifier = async (token) => {
  if (token === "token-alice") {
    return {
      userId: ALICE_ID,
      email: "alice@virallens.ai",
      fullName: "Alice",
      role: "authenticated",
    };
  }
  if (token === "token-bob") {
    return {
      userId: BOB_ID,
      email: "bob@virallens.ai",
      fullName: "Bob",
      role: "authenticated",
    };
  }
  throw new AppError(401, "INVALID_TOKEN", "Invalid token");
};

describe("SlidingWindowChunkingService unit tests", () => {
  const chunker = new SlidingWindowChunkingService();

  it("splits multi-page text with configurable size & overlap while preserving page references and deterministic order", () => {
    const page1Words = Array.from(
      { length: 40 },
      (_, i) => `p1w${String(i).padStart(2, "0")}`,
    ).join(" ");
    const page2Words = Array.from(
      { length: 25 },
      (_, i) => `p2w${String(i).padStart(2, "0")}`,
    ).join(" ");

    const extraction: PdfExtractionResult = {
      totalPages: 2,
      totalCharacters: page1Words.length + page2Words.length,
      pages: [
        { pageNumber: 1, text: page1Words, characterCount: page1Words.length },
        { pageNumber: 2, text: page2Words, characterCount: page2Words.length },
      ],
    };

    const chunks = chunker.chunkPages(extraction, {
      chunkSize: 120,
      chunkOverlap: 30,
    });

    assert.ok(chunks.length >= 4);
    // Deterministic sequential chunkIndex 0..N-1
    assert.deepEqual(
      chunks.map((c) => c.chunkIndex),
      chunks.map((_, idx) => idx),
    );

    const page1Chunks = chunks.filter((c) => c.pageNumber === 1);
    const page2Chunks = chunks.filter((c) => c.pageNumber === 2);
    assert.ok(page1Chunks.length >= 2);
    assert.ok(page2Chunks.length >= 2);

    // Chunks on page 1 must not contain page 2 text and vice versa
    for (const c of page1Chunks) {
      assert.equal(c.content.includes("p2w"), false);
      assert.ok(c.content.length <= 120);
      assert.ok(c.content.trim().length > 0);
    }
    for (const c of page2Chunks) {
      assert.equal(c.content.includes("p1w"), false);
      assert.ok(c.content.length <= 120);
    }

    // Verify overlapping boundary between consecutive page 1 chunks
    const first = page1Chunks[0]!.content;
    const second = page1Chunks[1]!.content;
    const tailWords = first.split(" ").slice(-2);
    assert.ok(
      tailWords.some((w) => second.includes(w)),
      "Expected consecutive chunks on same page to overlap",
    );

    // Verify deterministic repeatability
    const chunksAgain = chunker.chunkPages(extraction, {
      chunkSize: 120,
      chunkOverlap: 30,
    });
    assert.deepEqual(chunksAgain, chunks);
  });

  it("skips blank and whitespace-only pages safely while preserving surrounding page numbers", () => {
    const extraction: PdfExtractionResult = {
      totalPages: 4,
      totalCharacters: 24,
      pages: [
        { pageNumber: 1, text: "First page.", characterCount: 11 },
        { pageNumber: 2, text: "   \n\t   ", characterCount: 8 },
        { pageNumber: 3, text: "", characterCount: 0 },
        { pageNumber: 4, text: "Fourth page.", characterCount: 12 },
      ],
    };

    const chunks = chunker.chunkPages(extraction);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0]?.pageNumber, 1);
    assert.equal(chunks[0]?.chunkIndex, 0);
    assert.equal(chunks[0]?.content, "First page.");
    assert.equal(chunks[1]?.pageNumber, 4);
    assert.equal(chunks[1]?.chunkIndex, 1);
    assert.equal(chunks[1]?.content, "Fourth page.");
  });

  it("handles empty documents without creating whitespace chunks", () => {
    assert.deepEqual(
      chunker.chunkPages({ totalPages: 0, totalCharacters: 0, pages: [] }),
      [],
    );
    assert.deepEqual(
      chunker.chunkPages({
        totalPages: 2,
        totalCharacters: 6,
        pages: [
          { pageNumber: 1, text: "   ", characterCount: 3 },
          { pageNumber: 2, text: "\n\t\n", characterCount: 3 },
        ],
      }),
      [],
    );
  });

  it("rejects invalid chunkSize / chunkOverlap configurations", () => {
    const extraction: PdfExtractionResult = {
      totalPages: 1,
      totalCharacters: 10,
      pages: [{ pageNumber: 1, text: "Sample text", characterCount: 11 }],
    };

    assert.throws(
      () => chunker.chunkPages(extraction, { chunkSize: 100, chunkOverlap: 100 }),
      (err: unknown) =>
        err instanceof AppError && err.code === "INVALID_CHUNKING_CONFIG",
    );
    assert.throws(
      () => chunker.chunkPages(extraction, { chunkSize: 0, chunkOverlap: 0 }),
      (err: unknown) =>
        err instanceof AppError && err.code === "INVALID_CHUNKING_CONFIG",
    );
  });

  it("handles very long unbroken URLs/tokens without infinite loops or dropped characters", () => {
    const tokenTail = Array.from({ length: 80 }, (_, i) =>
      String(i).padStart(3, "0"),
    ).join("");
    const longUrl = `https://example.com/${tokenTail}`;
    const extraction: PdfExtractionResult = {
      totalPages: 1,
      totalCharacters: longUrl.length,
      pages: [{ pageNumber: 1, text: longUrl, characterCount: longUrl.length }],
    };

    const chunks = chunker.chunkPages(extraction, {
      chunkSize: 100,
      chunkOverlap: 20,
    });

    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(chunk.content.length <= 100);
      assert.ok(chunk.content.trim().length > 0);
    }

    // Reconstruct text across overlapping windows to ensure zero dropped characters
    let reconstructed = chunks[0]!.content;
    for (let i = 1; i < chunks.length; i += 1) {
      const prev = chunks[i - 1]!.content;
      const curr = chunks[i]!.content;
      let overlapLen = 0;
      for (let len = Math.min(prev.length, curr.length); len >= 1; len -= 1) {
        if (prev.endsWith(curr.slice(0, len))) {
          overlapLen = len;
          break;
        }
      }
      reconstructed += curr.slice(overlapLen);
    }
    assert.equal(reconstructed, longUrl);
  });

  it("never exceeds chunkSize when splitting at paragraph, line, or sentence boundaries and preserves overlap", () => {
    const text =
      "First sentence ends right here. Second sentence follows!\n\nThird paragraph starts after break and continues onward with enough words to force another split.";
    const extraction: PdfExtractionResult = {
      totalPages: 1,
      totalCharacters: text.length,
      pages: [{ pageNumber: 1, text, characterCount: text.length }],
    };

    const chunks = chunker.chunkPages(extraction, {
      chunkSize: 58,
      chunkOverlap: 18,
    });

    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(
        chunk.content.length <= 58,
        `Chunk exceeded chunkSize 58: length=${chunk.content.length}`,
      );
      assert.ok(chunk.content.trim().length > 0);
    }

    // Even across paragraph/sentence boundaries, consecutive chunks share overlap text
    for (let i = 1; i < chunks.length; i += 1) {
      const prevTail = chunks[i - 1]!.content.slice(-18).trim();
      const firstWord = chunks[i]!.content.split(/\s+/)[0] ?? "";
      assert.ok(
        prevTail.includes(firstWord) ||
          chunks[i]!.content.includes(prevTail.split(/\s+/).pop() ?? ""),
        `Expected overlap between chunk ${i - 1} and ${i}`,
      );
    }
  });
});

describe("SupabaseDocumentsRepository.replaceVersionChunks safety & rollback", () => {
  const docId = "21212121-2121-4121-8121-212121212121";
  const verId = "22222222-2222-4222-8222-222222222222";

  function createMockDb(options: {
    initialRows?: Array<Record<string, unknown>>;
    failDeleteAtCall?: number;
    failInsertAtCall?: number;
  }) {
    let rows = [...(options.initialRows ?? [])];
    let deleteCalls = 0;
    let insertCalls = 0;

    const client: UserScopedDbClient = {
      from(table: string) {
        assert.equal(table, "document_chunks");
        return {
          select() {
            const chain = {
              eq() {
                return chain;
              },
              order() {
                return chain;
              },
              returns: async () => ({
                data: rows.map((r) => ({ ...r })),
                error: null,
              }),
            };
            return chain;
          },
          delete() {
            const chain = {
              eq() {
                return chain;
              },
              then(
                resolve: (value: { error: { message: string } | null }) => void,
              ) {
                deleteCalls += 1;
                if (options.failDeleteAtCall === deleteCalls) {
                  resolve({
                    error: { message: "secret_pg_table_constraint_error" },
                  });
                  return;
                }
                rows = [];
                resolve({ error: null });
              },
            };
            return chain;
          },
          insert(batch: Array<Record<string, unknown>>) {
            insertCalls += 1;
            if (options.failInsertAtCall === insertCalls) {
              return Promise.resolve({
                error: { message: "secret_pg_insert_violation" },
              });
            }
            for (const item of batch) {
              rows.push({
                id: item.id ?? randomUUID(),
                created_at: item.created_at ?? new Date().toISOString(),
                ...item,
              });
            }
            return Promise.resolve({ error: null });
          },
        } as unknown as ReturnType<UserScopedDbClient["from"]>;
      },
    };

    return {
      repo: new SupabaseDocumentsRepository(() => client),
      getRows: () => rows,
      getCalls: () => ({ deleteCalls, insertCalls }),
    };
  }

  function makeDrafts(count: number) {
    return Array.from({ length: count }, (_, idx) => ({
      chunkIndex: idx,
      pageNumber: 1,
      content: `Chunk ${idx}`,
      characterCount: 7 + String(idx).length,
      tokenCount: 2,
      metadata: {
        charStart: 0,
        charEnd: 8,
        chunkSize: 1000,
        chunkOverlap: 150,
      },
    }));
  }

  it("handles delete failure cleanly without attempting inserts or leaking raw DB error", async () => {
    const prior = [
      {
        id: "old-1",
        document_id: docId,
        document_version_id: verId,
        user_id: ALICE_ID,
        chunk_index: 0,
        page_number: 1,
        content: "Original chunk",
        token_count: 4,
        metadata: {},
        created_at: "2026-12-10T00:00:00.000Z",
      },
    ];
    const mock = createMockDb({ initialRows: prior, failDeleteAtCall: 1 });

    await assert.rejects(
      () =>
        mock.repo.replaceVersionChunks(aliceAuth, {
          documentId: docId,
          versionId: verId,
          chunks: makeDrafts(2),
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "DOCUMENT_CHUNKS_SAVE_FAILED" &&
        err.details === undefined,
    );

    assert.equal(mock.getCalls().insertCalls, 0);
    assert.equal(mock.getRows().length, 1);
    assert.equal(mock.getRows()[0]?.content, "Original chunk");
  });

  it("rolls back partial batch insert failure and restores prior snapshot chunks", async () => {
    const prior = [
      {
        id: "old-1",
        document_id: docId,
        document_version_id: verId,
        user_id: ALICE_ID,
        chunk_index: 0,
        page_number: 1,
        content: "Original chunk",
        token_count: 4,
        metadata: {},
        created_at: "2026-12-10T00:00:00.000Z",
      },
    ];
    // 150 chunks -> 2 batches (100 + 50); fail insert call #2
    const mock = createMockDb({ initialRows: prior, failInsertAtCall: 2 });

    await assert.rejects(
      () =>
        mock.repo.replaceVersionChunks(aliceAuth, {
          documentId: docId,
          versionId: verId,
          chunks: makeDrafts(150),
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "DOCUMENT_CHUNKS_SAVE_FAILED" &&
        err.details === undefined,
    );

    assert.equal(mock.getRows().length, 1);
    assert.equal(mock.getRows()[0]?.id, "old-1");
    assert.equal(mock.getRows()[0]?.content, "Original chunk");
  });

  it("throws DOCUMENT_CHUNKS_ROLLBACK_FAILED instead of succeeding silently when snapshot restore fails", async () => {
    const prior = [
      {
        id: "old-1",
        document_id: docId,
        document_version_id: verId,
        user_id: ALICE_ID,
        chunk_index: 0,
        page_number: 1,
        content: "Original chunk",
        token_count: 4,
        metadata: {},
        created_at: "2026-12-10T00:00:00.000Z",
      },
    ];
    // Fail insert call #1 (new batch) AND fail rollback delete call #2
    const mock = createMockDb({
      initialRows: prior,
      failInsertAtCall: 1,
      failDeleteAtCall: 2,
    });

    await assert.rejects(
      () =>
        mock.repo.replaceVersionChunks(aliceAuth, {
          documentId: docId,
          versionId: verId,
          chunks: makeDrafts(5),
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "DOCUMENT_CHUNKS_ROLLBACK_FAILED",
    );
  });
});

describe("Chunking API integration, idempotency, version isolation, and security", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  async function seedVersionedDoc(
    harness: ReturnType<typeof createChunkHarness>,
    docId: string,
    versionId: string,
    versionNumber: number,
    pdfBuffer: Buffer,
    setAsCurrent = true,
  ) {
    const storagePath = `${ALICE_ID}/${docId}/${versionId}.pdf`;
    await harness.storageService.uploadPdf({
      storagePath,
      buffer: pdfBuffer,
      contentType: "application/pdf",
    });
    if (!harness.documents.has(docId)) {
      await harness.repository.createDocument(aliceAuth, {
        id: docId,
        title: "Chunked Doc",
        fileName: "chunked.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: pdfBuffer.byteLength,
        storagePath,
      });
    }
    await harness.repository.createDocumentVersion(aliceAuth, {
      id: versionId,
      documentId: docId,
      versionNumber,
      storagePath,
      fileHash: `hash-v${versionNumber}`,
      fileSizeBytes: pdfBuffer.byteLength,
    });
    if (setAsCurrent) {
      await harness.repository.setCurrentVersion(aliceAuth, {
        documentId: docId,
        versionId,
      });
    }
  }

  it("extracts, chunks, persists idempotently on retries, and lists chunks for active version", async () => {
    const harness = createChunkHarness();
    const docId = "12121212-1212-4121-8121-121212121212";
    const verId = "13131313-1313-4131-8131-131313131313";

    const longSentence = Array.from(
      { length: 30 },
      (_, i) => `word${i}`,
    ).join(" ");
    await seedVersionedDoc(
      harness,
      docId,
      verId,
      1,
      buildPdfBuffer([longSentence, "   ", "Closing page content"]),
    );

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
      }),
    });
    servers.push(server);

    // First extraction with custom chunkSize=120, chunkOverlap=25
    const ext1 = await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chunkSize: 120, chunkOverlap: 25 }),
    });
    assert.equal(ext1.status, 200);
    const ext1Body = (await ext1.json()) as {
      success: boolean;
      data: DocumentExtractionResult;
    };
    const initialCount = ext1Body.data.chunking.chunkCount;
    assert.ok(initialCount >= 3);

    // Retry extraction (idempotent: exact same chunk count, zero duplicates)
    const ext2 = await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chunkSize: 120, chunkOverlap: 25 }),
    });
    assert.equal(ext2.status, 200);
    const ext2Body = (await ext2.json()) as {
      data: DocumentExtractionResult;
    };
    assert.equal(ext2Body.data.chunking.chunkCount, initialCount);
    assert.equal(harness.chunksByVersion.get(verId)?.length, initialCount);

    // Re-chunk with larger chunkSize (500) -> old smaller chunks replaced, zero stale rows left
    const ext3 = await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chunkSize: 500, chunkOverlap: 50 }),
    });
    assert.equal(ext3.status, 200);
    const ext3Body = (await ext3.json()) as {
      data: DocumentExtractionResult;
    };
    assert.equal(ext3Body.data.chunking.chunkCount, 2);
    assert.equal(harness.chunksByVersion.get(verId)?.length, 2);

    // Re-extract with 120/25 for paginated list check below
    await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ chunkSize: 120, chunkOverlap: 25 }),
    });

    // Fetch chunks via GET /api/documents/:id/chunks
    const listRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks?page=1&limit=10`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      success: boolean;
      data: ListDocumentChunksResult;
    };

    assert.equal(listBody.data.versionId, verId);
    assert.equal(listBody.data.chunks.length, initialCount);
    assert.equal(listBody.data.chunks[0]?.pageNumber, 1);
    assert.equal(
      listBody.data.chunks[listBody.data.chunks.length - 1]?.pageNumber,
      3,
    );
    assert.equal(
      "storagePath" in listBody.data.chunks[0]!,
      false,
    );
  });

  it("isolates chunks across versions and blocks cross-user or mismatched version access", async () => {
    const harness = createChunkHarness();
    const docId = "14141414-1414-4141-8141-141414141414";
    const v1Id = "15151515-1515-4151-8151-151515151515";
    const v2Id = "16161616-1616-4161-8161-161616161616";
    const otherDocId = "17171717-1717-4171-8171-171717171717";
    const otherVerId = "18181818-1818-4181-8181-181818181818";

    await seedVersionedDoc(
      harness,
      docId,
      v1Id,
      1,
      buildPdfBuffer(["Old Version One Text"]),
      true,
    );
    await seedVersionedDoc(
      harness,
      otherDocId,
      otherVerId,
      1,
      buildPdfBuffer(["Other Document Text"]),
      true,
    );

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
      }),
    });
    servers.push(server);

    // Extract v1
    await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });

    // Upgrade document to v2 and extract v2
    await seedVersionedDoc(
      harness,
      docId,
      v2Id,
      2,
      buildPdfBuffer(["New Version Two Text"]),
      true,
    );
    await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });

    // Active chunks query returns ONLY v2 chunks, never contaminated by v1
    const v2ChunksRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    const v2ChunksBody = (await v2ChunksRes.json()) as {
      data: ListDocumentChunksResult;
    };
    assert.equal(v2ChunksRes.status, 200);
    assert.equal(v2ChunksBody.data.versionId, v2Id);
    assert.equal(v2ChunksBody.data.chunks.length, 1);
    assert.equal(v2ChunksBody.data.chunks[0]?.content, "New Version Two Text");
    assert.equal(v2ChunksBody.data.chunks[0]?.documentVersionId, v2Id);

    // Passing a versionId from another document is rejected with 404
    const mismatchedVerRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks?versionId=${otherVerId}`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(mismatchedVerRes.status, 404);

    // Cross-user access by Bob is rejected with 404, unauthenticated with 401
    const bobRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks`,
      { headers: { Authorization: "Bearer token-bob" } },
    );
    assert.equal(bobRes.status, 404);

    const unauthRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks`,
    );
    assert.equal(unauthRes.status, 401);
  });

  it("handles chunk persistence DB failures by reverting status to failed", async () => {
    const harness = createChunkHarness();
    const docId = "19191919-1919-4191-8191-191919191919";
    const verId = "20202020-2020-4202-8202-202020202020";

    await seedVersionedDoc(
      harness,
      docId,
      verId,
      1,
      buildPdfBuffer(["Valid text that fails on DB insert"]),
      true,
    );

    const failingRepo: DocumentsRepository = {
      ...harness.repository,
      async replaceVersionChunks() {
        throw new AppError(
          500,
          "DOCUMENT_CHUNKS_SAVE_FAILED",
          "Simulated chunk insert error",
        );
      },
    };

    const extractor: PdfExtractionService = {
      async extractPages() {
        return {
          totalPages: 1,
          totalCharacters: 34,
          pages: [
            {
              pageNumber: 1,
              text: "Valid text that fails on DB insert",
              characterCount: 34,
            },
          ],
        };
      },
    };

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: failingRepo,
        pdfExtractionService: extractor,
      }),
    });
    servers.push(server);

    const res = await fetch(`${server.baseUrl}/api/documents/${docId}/extract`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(res.status, 500);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.errorMessage, "Simulated chunk insert error");
    assert.equal(harness.chunksByVersion.get(verId), undefined);
  });

  it("rejects simultaneous extraction requests on the same version with 409 and rejects malformed API inputs with 400", async () => {
    const harness = createChunkHarness();
    const docId = "23232323-2323-4232-8232-232323232323";
    const verId = "24242424-2424-4242-8242-242424242424";

    await seedVersionedDoc(
      harness,
      docId,
      verId,
      1,
      buildPdfBuffer(["Concurrent safe content"]),
      true,
    );

    let releaseExtraction!: () => void;
    const extractionGate = new Promise<void>((resolve) => {
      releaseExtraction = resolve;
    });

    const slowOnceExtractor: PdfExtractionService = {
      async extractPages() {
        await extractionGate;
        return {
          totalPages: 1,
          totalCharacters: 23,
          pages: [
            {
              pageNumber: 1,
              text: "Concurrent safe content",
              characterCount: 23,
            },
          ],
        };
      },
    };

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        pdfExtractionService: slowOnceExtractor,
      }),
    });
    servers.push(server);

    // Malformed API inputs -> 400 VALIDATION_ERROR
    const badOverlap = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ chunkSize: 100, chunkOverlap: 150 }),
      },
    );
    assert.equal(badOverlap.status, 400);

    const badSize = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ chunkSize: 10 }),
      },
    );
    assert.equal(badSize.status, 400);

    const badVersionExtract = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ versionId: "not-a-uuid" }),
      },
    );
    assert.equal(badVersionExtract.status, 400);

    const badChunksQuery = await fetch(
      `${server.baseUrl}/api/documents/${docId}/chunks?page=0&limit=500&versionId=bad`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(badChunksQuery.status, 400);

    // Start first extraction and hold at gate
    const firstPromise = fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );

    // Give event loop a tick so first request acquires the per-version lock
    await new Promise((r) => setTimeout(r, 30));

    const secondRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/extract`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(secondRes.status, 409);

    releaseExtraction();
    const firstRes = await firstPromise;
    assert.equal(firstRes.status, 200);
    assert.equal(harness.chunksByVersion.get(verId)?.length, 1);
  });
});
