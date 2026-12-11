import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { ApiError, type EmbedContentResponse } from "@google/genai";
import { createApp, type CreateAppOptions } from "../src/app.js";
import {
  SupabaseDocumentsRepository,
  type CreateDocumentRecordInput,
  type CreateDocumentVersionRecordInput,
  type DocumentsRepository,
  type UserScopedDbClient,
} from "../src/repositories/documents.repository.js";
import { createDocumentsService } from "../src/services/documents.service.js";
import {
  createEmbeddingService,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
  REQUIRED_EMBEDDING_DIMENSIONS,
  type EmbeddingProviderClient,
} from "../src/services/embedding.service.js";
import type { StorageService } from "../src/services/storage.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  ChunkEmbeddingUpdate,
  DocumentChunkEmbeddingTarget,
  DocumentChunkRecord,
  DocumentEmbeddingResult,
  DocumentRecord,
  DocumentVersionRecord,
} from "../src/types/documents.js";
import { AppError } from "../src/utils/appError.js";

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

function l2Norm(vec: number[]): number {
  return Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
}

function makeNormalizedVector(
  seed: number,
  dimensions = REQUIRED_EMBEDDING_DIMENSIONS,
): number[] {
  const raw = Array.from({ length: dimensions }, (_, i) =>
    (seed + 1) * 0.001 + i * 0.00001,
  );
  const norm = l2Norm(raw);
  return raw.map((v) => v / norm);
}

interface StoredChunkState extends DocumentChunkRecord {
  userId: string;
  embedding: number[] | null;
  embeddingModel: string | null;
  embeddedAt: string | null;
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

function createEmbeddingHarness() {
  const documents = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersionRecord>();
  const chunksByVersion = new Map<string, StoredChunkState[]>();

  const storageService: StorageService = {
    async uploadPdf() {
      return;
    },
    async downloadObject() {
      return Buffer.from("%PDF-1.4\n%%EOF\n");
    },
    async removeObject() {
      return;
    },
    async removeObjects() {
      return;
    },
    async createSignedDownloadUrl() {
      return { signedUrl: "https://storage.local.test/signed" };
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
        pageCount: 1,
        status: "ready",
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
      const rows: StoredChunkState[] = input.chunks.map((chunk) => ({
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
        embedding: null,
        embeddingModel: null,
        embeddedAt: null,
      }));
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
        .sort((a, b) => a.chunkIndex - b.chunkIndex);
      const start = (input.page - 1) * input.limit;
      return {
        chunks: all.slice(start, start + input.limit),
        total: all.length,
      };
    },
    async listVersionChunksForEmbedding(
      auth: AuthenticatedUser,
      input: { documentId: string; versionId: string },
    ): Promise<DocumentChunkEmbeddingTarget[]> {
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
          embeddingModel: c.embeddingModel,
          embeddedAt: c.embeddedAt,
          hasEmbedding:
            c.embedding !== null &&
            c.embeddingModel !== null &&
            c.embeddedAt !== null,
        }));
    },
    async updateVersionChunkEmbeddings(
      auth: AuthenticatedUser,
      input: {
        documentId: string;
        versionId: string;
        updates: ChunkEmbeddingUpdate[];
      },
    ): Promise<{ updatedCount: number }> {
      const rows = chunksByVersion.get(input.versionId) ?? [];
      let updatedCount = 0;
      for (const update of input.updates) {
        const target = rows.find(
          (row) =>
            row.id === update.chunkId &&
            row.documentId === input.documentId &&
            row.documentVersionId === input.versionId &&
            row.userId === auth.userId,
        );
        if (!target) {
          throw new AppError(
            500,
            "EMBEDDING_PERSIST_FAILED",
            "Failed to persist chunk embeddings",
            { persistedInBatch: updatedCount },
          );
        }
        target.embedding = update.embedding;
        target.embeddingModel = update.embeddingModel;
        target.embeddedAt = update.embeddedAt;
        updatedCount += 1;
      }
      return { updatedCount };
    },
  };

  return {
    documents,
    versions,
    chunksByVersion,
    storageService,
    repository,
  };
}

async function seedDocWithChunks(
  harness: ReturnType<typeof createEmbeddingHarness>,
  params: {
    auth?: AuthenticatedUser;
    documentId: string;
    versionId: string;
    versionNumber?: number;
    chunkContents: string[];
    setCurrent?: boolean;
    status?: "pending" | "processing" | "ready" | "failed";
  },
) {
  const auth = params.auth ?? aliceAuth;
  if (!harness.documents.has(params.documentId)) {
    await harness.repository.createDocument(auth, {
      id: params.documentId,
      title: "Embedding Test Doc",
      fileName: "test.pdf",
      mimeType: "application/pdf",
      fileSizeBytes: 1024,
      storagePath: `${auth.userId}/${params.documentId}/${params.versionId}.pdf`,
    });
  }

  await harness.repository.createDocumentVersion(auth, {
    id: params.versionId,
    documentId: params.documentId,
    versionNumber: params.versionNumber ?? 1,
    storagePath: `${auth.userId}/${params.documentId}/${params.versionId}.pdf`,
    fileHash: "abc123",
    fileSizeBytes: 1024,
  });

  if (params.setCurrent !== false) {
    await harness.repository.setCurrentVersion(auth, {
      documentId: params.documentId,
      versionId: params.versionId,
    });
  }

  await harness.repository.updateExtractionStatus(auth, {
    documentId: params.documentId,
    versionId: params.versionId,
    status: params.status ?? "ready",
  });

  await harness.repository.replaceVersionChunks(auth, {
    documentId: params.documentId,
    versionId: params.versionId,
    chunks: params.chunkContents.map((content, idx) => ({
      chunkIndex: idx,
      pageNumber: idx + 1,
      content,
      characterCount: content.length,
      tokenCount: Math.ceil(content.length / 4),
      metadata: {
        charStart: 0,
        charEnd: content.length,
        chunkSize: 1000,
        chunkOverlap: 150,
      },
    })),
  });
}

function createFakeGeminiResponse(
  inputs: string[],
  options: {
    dimensions?: number;
    mutateVector?: (idx: number, vec: number[]) => number[];
    seedOffset?: number;
    unnormalizedScale?: number;
  } = {},
): EmbedContentResponse {
  const dims = options.dimensions ?? REQUIRED_EMBEDDING_DIMENSIONS;
  const offset = options.seedOffset ?? 0;
  const scale = options.unnormalizedScale ?? 1;

  const embeddings = inputs.map((_, index) => {
    const baseVec = makeNormalizedVector(offset + index, dims).map(
      (v) => v * scale,
    );
    const values = options.mutateVector
      ? options.mutateVector(index, baseVec)
      : baseVec;
    return { values };
  });

  return { embeddings } as EmbedContentResponse;
}

describe("Gemini EmbeddingService unit tests", () => {
  it("batches inputs with RETRIEVAL_DOCUMENT, L2-normalizes 1536-dim truncated outputs, and supports RETRIEVAL_QUERY", async () => {
    const calls: Array<{
      contents: string[];
      taskType: string;
      model: string;
      outputDimensionality: number;
    }> = [];

    const fakeClient: EmbeddingProviderClient = {
      async embedContents(params) {
        calls.push({
          contents: params.contents,
          taskType: params.taskType,
          model: params.model,
          outputDimensionality: params.outputDimensionality,
        });
        assert.equal(params.model, "gemini-embedding-001");
        assert.equal(params.outputDimensionality, 1536);
        // Simulate unnormalized truncated vectors returned by gemini-embedding-001 at 1536 dims
        return createFakeGeminiResponse(params.contents, {
          seedOffset: (calls.length - 1) * 10,
          unnormalizedScale: 2.5,
        });
      },
    };

    const service = createEmbeddingService({
      client: fakeClient,
      defaultBatchSize: 2,
    });

    const vectors = await service.embedTexts([
      "chunk zero",
      "chunk one",
      "chunk two",
      "chunk three",
      "chunk four",
    ]);

    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => c.contents.length),
      [2, 2, 1],
    );
    assert.ok(calls.every((c) => c.taskType === EMBEDDING_TASK_TYPES.DOCUMENT));
    assert.equal(vectors.length, 5);
    for (const vec of vectors) {
      assert.equal(vec.length, 1536);
      assert.ok(Math.abs(l2Norm(vec) - 1) < 1e-6);
    }

    const queryVec = await service.embedQuery("find revenue numbers");
    assert.equal(calls.length, 4);
    assert.equal(calls[3]?.taskType, EMBEDDING_TASK_TYPES.QUERY);
    assert.equal(queryVec.length, 1536);
    assert.ok(Math.abs(l2Norm(queryVec) - 1) < 1e-6);
  });

  it("rejects invalid vector dimensions, non-finite values, zero-norm vectors, and mismatched counts", async () => {
    const wrongDimService = createEmbeddingService({
      maxRetries: 0,
      client: {
        async embedContents(params) {
          return createFakeGeminiResponse(params.contents, { dimensions: 768 });
        },
      },
    });

    await assert.rejects(
      () => wrongDimService.embedBatch(["alpha"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 502 &&
        err.code === "INVALID_EMBEDDING_DIMENSIONS",
    );

    const nanService = createEmbeddingService({
      maxRetries: 0,
      client: {
        async embedContents(params) {
          return createFakeGeminiResponse(params.contents, {
            mutateVector: (_idx, vec) => {
              vec[0] = Number.NaN;
              return vec;
            },
          });
        },
      },
    });

    await assert.rejects(
      () => nanService.embedBatch(["alpha"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 502 &&
        err.code === "INVALID_EMBEDDING_VECTOR",
    );

    const zeroVecService = createEmbeddingService({
      maxRetries: 0,
      client: {
        async embedContents(params) {
          return createFakeGeminiResponse(params.contents, {
            mutateVector: () => new Array(REQUIRED_EMBEDDING_DIMENSIONS).fill(0),
          });
        },
      },
    });

    await assert.rejects(
      () => zeroVecService.embedBatch(["alpha"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 502 &&
        err.code === "INVALID_EMBEDDING_VECTOR",
    );

    const shortCountService = createEmbeddingService({
      maxRetries: 0,
      client: {
        async embedContents(params) {
          const full = createFakeGeminiResponse(params.contents);
          return { embeddings: (full.embeddings ?? []).slice(0, 1) };
        },
      },
    });

    await assert.rejects(
      () => shortCountService.embedBatch(["alpha", "beta"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 502 &&
        err.code === "INVALID_EMBEDDING_RESPONSE",
    );
  });

  it("retries transient rate-limit failures with exponential backoff and jitter, and times out stalled requests", async () => {
    let attempts = 0;
    const sleepDelays: number[] = [];

    const recoveringService = createEmbeddingService({
      maxRetries: 2,
      baseRetryDelayMs: 100,
      randomFn: () => 0.5, // jitter = floor(0.5 * 100 * 0.5) = 25ms
      sleepFn: async (ms) => {
        sleepDelays.push(ms);
      },
      client: {
        async embedContents(params) {
          attempts += 1;
          if (attempts <= 2) {
            throw new ApiError({
              message: "Quota rate limit exceeded; key=AIza-secret",
              status: 429,
            });
          }
          return createFakeGeminiResponse(params.contents);
        },
      },
    });

    const vectors = await recoveringService.embedBatch(["alpha"]);
    assert.equal(attempts, 3);
    assert.deepEqual(sleepDelays, [125, 225]);
    assert.equal(vectors.length, 1);

    const exhaustedRateLimitService = createEmbeddingService({
      maxRetries: 1,
      baseRetryDelayMs: 5,
      sleepFn: async () => {},
      client: {
        async embedContents() {
          throw new ApiError({
            message: "Rate limit reached; secret-detail",
            status: 429,
          });
        },
      },
    });

    await assert.rejects(
      () => exhaustedRateLimitService.embedBatch(["alpha"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 429 &&
        err.code === "EMBEDDING_RATE_LIMITED" &&
        !err.message.includes("secret-detail"),
    );

    const timedOutService = createEmbeddingService({
      timeoutMs: 15,
      maxRetries: 0,
      client: {
        async embedContents(params) {
          return await new Promise<EmbedContentResponse>((_resolve, reject) => {
            params.abortSignal?.addEventListener("abort", () => {
              reject(params.abortSignal?.reason);
            });
          });
        },
      },
    });

    await assert.rejects(
      () => timedOutService.embedBatch(["alpha"]),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 504 &&
        err.code === "EMBEDDING_TIMEOUT",
    );
  });
});

describe("SupabaseDocumentsRepository embedding persistence & scoping", () => {
  it("scopes updates by chunk id, document_id, document_version_id, and user_id and formats vector literal", async () => {
    const recordedUpdates: Array<{
      payload: Record<string, unknown>;
      filters: Array<[string, unknown]>;
    }> = [];

    const mockClient = {
      from(table: string) {
        assert.equal(table, "document_chunks");
        const filters: Array<[string, unknown]> = [];
        let capturedPayload: Record<string, unknown> = {};
        const builder = {
          update(payload: Record<string, unknown>) {
            capturedPayload = payload;
            return builder;
          },
          eq(column: string, value: unknown) {
            filters.push([column, value]);
            return builder;
          },
          select(_cols: string) {
            return builder;
          },
          async maybeSingle() {
            recordedUpdates.push({ payload: capturedPayload, filters });
            return { data: { id: "chunk-1" }, error: null };
          },
        };
        return builder;
      },
    } as unknown as UserScopedDbClient;

    const repo = new SupabaseDocumentsRepository(() => mockClient);
    const vec = makeNormalizedVector(3);
    const result = await repo.updateVersionChunkEmbeddings(aliceAuth, {
      documentId: "doc-1",
      versionId: "ver-1",
      updates: [
        {
          chunkId: "chunk-1",
          embedding: vec,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
          embeddedAt: "2026-12-11T00:00:00.000Z",
        },
      ],
    });

    assert.equal(result.updatedCount, 1);
    assert.equal(recordedUpdates.length, 1);
    assert.equal(typeof recordedUpdates[0]?.payload.embedding, "string");
    assert.ok(
      (recordedUpdates[0]?.payload.embedding as string).startsWith("[") &&
        (recordedUpdates[0]?.payload.embedding as string).endsWith("]"),
    );
    assert.deepEqual(recordedUpdates[0]?.filters, [
      ["id", "chunk-1"],
      ["document_id", "doc-1"],
      ["document_version_id", "ver-1"],
      ["user_id", ALICE_ID],
    ]);
  });

  it("throws safe EMBEDDING_PERSIST_FAILED without leaking raw DB errors", async () => {
    const mockClient = {
      from() {
        const builder = {
          update() {
            return builder;
          },
          eq() {
            return builder;
          },
          select() {
            return builder;
          },
          async maybeSingle() {
            return {
              data: null,
              error: { message: "secret_pg_internal_constraint_name" },
            };
          },
        };
        return builder;
      },
    } as unknown as UserScopedDbClient;

    const repo = new SupabaseDocumentsRepository(() => mockClient);

    await assert.rejects(
      () =>
        repo.updateVersionChunkEmbeddings(aliceAuth, {
          documentId: "doc-1",
          versionId: "ver-1",
          updates: [
            {
              chunkId: "chunk-1",
              embedding: makeNormalizedVector(0),
              embeddingModel: DEFAULT_EMBEDDING_MODEL,
              embeddedAt: "2026-12-11T00:00:00.000Z",
            },
          ],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "EMBEDDING_PERSIST_FAILED" &&
        !err.message.includes("secret_pg"),
    );
  });
});

describe("POST /api/documents/:id/embed integration tests (Gemini)", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("embeds chunks across multiple batches, skips already-embedded chunks, and supports explicit regeneration", async () => {
    const harness = createEmbeddingHarness();
    const docId = "12121212-1212-4121-8121-121212121212";
    const verId = "13131313-1313-4131-8131-131313131313";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: [
        "Chunk zero text",
        "Chunk one text",
        "Chunk two text",
        "Chunk three text",
        "Chunk four text",
      ],
    });

    const batchCalls: string[][] = [];
    let callCounter = 0;
    const embeddingService = createEmbeddingService({
      defaultBatchSize: 2,
      client: {
        async embedContents(params) {
          callCounter += 1;
          batchCalls.push(params.contents);
          assert.equal(params.taskType, EMBEDDING_TASK_TYPES.DOCUMENT);
          return createFakeGeminiResponse(params.contents, {
            seedOffset: callCounter * 100,
          });
        },
      },
    });

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService,
      }),
    });
    servers.push(server);

    const firstRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    const firstJson = (await firstRes.json()) as {
      success: boolean;
      data: DocumentEmbeddingResult;
    };

    assert.equal(firstRes.status, 200);
    assert.equal(firstJson.success, true);
    assert.equal(firstJson.data.documentId, docId);
    assert.equal(firstJson.data.versionId, verId);
    assert.equal(firstJson.data.model, "gemini-embedding-001");
    assert.equal(firstJson.data.dimensions, 1536);
    assert.equal(firstJson.data.totalChunks, 5);
    assert.equal(firstJson.data.embeddedChunks, 5);
    assert.equal(firstJson.data.skippedChunks, 0);
    assert.equal(firstJson.data.failedChunks, 0);
    assert.equal(firstJson.data.batchesProcessed, 3);
    assert.equal(firstJson.data.regenerated, false);
    assert.equal(firstJson.data.status, "completed");
    assert.deepEqual(
      batchCalls.map((b) => b.length),
      [2, 2, 1],
    );

    const storedAfterFirst = harness.chunksByVersion.get(verId)!;
    assert.equal(storedAfterFirst.length, 5);
    for (const chunk of storedAfterFirst) {
      assert.equal(chunk.embedding?.length, 1536);
      assert.equal(chunk.embeddingModel, "gemini-embedding-001");
      assert.ok(chunk.embeddedAt);
    }
    const firstBatchVectorSnapshot = [...storedAfterFirst[0]!.embedding!];

    const secondRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
      },
    );
    const secondJson = (await secondRes.json()) as {
      data: DocumentEmbeddingResult;
    };
    assert.equal(secondRes.status, 200);
    assert.equal(secondJson.data.totalChunks, 5);
    assert.equal(secondJson.data.embeddedChunks, 0);
    assert.equal(secondJson.data.skippedChunks, 5);
    assert.equal(secondJson.data.batchesProcessed, 0);
    assert.equal(batchCalls.length, 3);

    const regenRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ regenerate: true }),
      },
    );
    const regenJson = (await regenRes.json()) as {
      data: DocumentEmbeddingResult;
    };
    assert.equal(regenRes.status, 200);
    assert.equal(regenJson.data.embeddedChunks, 5);
    assert.equal(regenJson.data.skippedChunks, 0);
    assert.equal(regenJson.data.regenerated, true);
    assert.equal(regenJson.data.batchesProcessed, 3);
    assert.equal(batchCalls.length, 6);
    assert.notDeepEqual(
      storedAfterFirst[0]!.embedding,
      firstBatchVectorSnapshot,
    );
  });

  it("re-embeds legacy non-Gemini vectors without deleting chunks or mixing models", async () => {
    const harness = createEmbeddingHarness();
    const docId = "31313131-3131-4131-8131-313131313131";
    const verId = "32323232-3232-4232-8232-323232323232";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: ["Legacy chunk A", "Current chunk B"],
    });

    // Simulate a legacy vector stored with another provider/model
    const legacyChunks = harness.chunksByVersion.get(verId)!;
    legacyChunks[0]!.embedding = makeNormalizedVector(999);
    legacyChunks[0]!.embeddingModel = "text-embedding-3-small";
    legacyChunks[0]!.embeddedAt = "2026-12-10T00:00:00.000Z";

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          client: {
            async embedContents(params) {
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(server);

    const res = await fetch(`${server.baseUrl}/api/documents/${docId}/embed`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });
    const body = (await res.json()) as { data: DocumentEmbeddingResult };

    assert.equal(res.status, 200);
    assert.equal(body.data.totalChunks, 2);
    assert.equal(body.data.embeddedChunks, 2);
    assert.equal(body.data.skippedChunks, 0);
    assert.equal(legacyChunks[0]!.embeddingModel, "gemini-embedding-001");
    assert.equal(legacyChunks[1]!.embeddingModel, "gemini-embedding-001");
  });

  it("handles empty documents cleanly without calling Gemini", async () => {
    const harness = createEmbeddingHarness();
    const docId = "14141414-1414-4141-8141-141414141414";
    const verId = "15151515-1515-4151-8151-151515151515";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: [],
    });

    let providerCalls = 0;
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          client: {
            async embedContents(params) {
              providerCalls += 1;
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(server);

    const res = await fetch(`${server.baseUrl}/api/documents/${docId}/embed`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });
    const body = (await res.json()) as { data: DocumentEmbeddingResult };

    assert.equal(res.status, 200);
    assert.equal(providerCalls, 0);
    assert.equal(body.data.totalChunks, 0);
    assert.equal(body.data.embeddedChunks, 0);
    assert.equal(body.data.skippedChunks, 0);
    assert.equal(body.data.failedChunks, 0);
    assert.equal(body.data.status, "completed");
  });

  it("resumes safely after partial batch rate-limit failure without duplicating work", async () => {
    const harness = createEmbeddingHarness();
    const docId = "16161616-1616-4161-8161-161616161616";
    const verId = "17171717-1717-4171-8171-171717171717";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: ["A", "B", "C", "D"],
    });

    let shouldRateLimitSecondBatch = true;
    const seenInputs: string[][] = [];
    const embeddingService = createEmbeddingService({
      defaultBatchSize: 2,
      maxRetries: 0,
      client: {
        async embedContents(params) {
          seenInputs.push(params.contents);
          if (shouldRateLimitSecondBatch && seenInputs.length === 2) {
            throw new ApiError({ message: "Rate limit", status: 429 });
          }
          return createFakeGeminiResponse(params.contents);
        },
      },
    });

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService,
      }),
    });
    servers.push(server);

    const failRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    const failBody = (await failRes.json()) as {
      success: boolean;
      error: { code: string; details?: Record<string, unknown> };
    };
    assert.equal(failRes.status, 429);
    assert.equal(failBody.success, false);
    assert.equal(failBody.error.code, "EMBEDDING_RATE_LIMITED");
    assert.equal(failBody.error.details?.embeddedChunks, 2);
    assert.equal(failBody.error.details?.failedChunks, 2);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");

    shouldRateLimitSecondBatch = false;
    const retryRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    const retryBody = (await retryRes.json()) as {
      data: DocumentEmbeddingResult;
    };
    assert.equal(retryRes.status, 200);
    assert.equal(retryBody.data.totalChunks, 4);
    assert.equal(retryBody.data.skippedChunks, 2);
    assert.equal(retryBody.data.embeddedChunks, 2);
    assert.deepEqual(seenInputs[2], ["C", "D"]);
    assert.equal(harness.documents.get(docId)?.status, "ready");
    assert.equal(harness.versions.get(verId)?.status, "ready");
  });

  it("isolates versions, defaults to active version, and blocks unauthorized, cross-user, and invalid version requests", async () => {
    const harness = createEmbeddingHarness();
    const docId = "18181818-1818-4181-8181-181818181818";
    const v1Id = "19191919-1919-4191-8191-191919191919";
    const v2Id = "20202020-2020-4202-8202-202020202020";
    const otherDocId = "21212121-2121-4212-8212-212121212121";
    const otherVerId = "22222222-2222-4222-8222-222222222222";

    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: v1Id,
      versionNumber: 1,
      chunkContents: ["Old Version One Chunk"],
      setCurrent: true,
    });
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: v2Id,
      versionNumber: 2,
      chunkContents: ["Active Version Two Chunk"],
      setCurrent: true,
    });
    await seedDocWithChunks(harness, {
      documentId: otherDocId,
      versionId: otherVerId,
      versionNumber: 1,
      chunkContents: ["Other Document Chunk"],
      setCurrent: true,
    });

    const embeddedInputs: string[][] = [];
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          client: {
            async embedContents(params) {
              embeddedInputs.push(params.contents);
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(server);

    const v2Res = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    const v2Body = (await v2Res.json()) as { data: DocumentEmbeddingResult };
    assert.equal(v2Res.status, 200);
    assert.equal(v2Body.data.versionId, v2Id);
    assert.deepEqual(embeddedInputs, [["Active Version Two Chunk"]]);
    assert.equal(harness.chunksByVersion.get(v1Id)![0]?.embedding, null);
    assert.ok(harness.chunksByVersion.get(v2Id)![0]?.embedding);

    const unauthRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      { method: "POST" },
    );
    assert.equal(unauthRes.status, 401);

    const bobRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-bob" },
      },
    );
    assert.equal(bobRes.status, 404);

    const wrongVersionRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ versionId: otherVerId }),
      },
    );
    assert.equal(wrongVersionRes.status, 404);

    const unknownVersionRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ versionId: randomUUID() }),
      },
    );
    assert.equal(unknownVersionRes.status, 404);

    const malformedVersionRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ versionId: "not-a-uuid" }),
      },
    );
    assert.equal(malformedVersionRes.status, 400);

    const oversizedBatchRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ batchSize: 101 }),
      },
    );
    assert.equal(oversizedBatchRes.status, 400);

    assert.equal(harness.chunksByVersion.get(v1Id)![0]?.embedding, null);
  });

  it("propagates invalid vector dimension failures and DB errors safely without saving corrupt state", async () => {
    const harness = createEmbeddingHarness();
    const docId = "23232323-2323-4232-8232-232323232323";
    const verId = "24242424-2424-4242-8242-242424242424";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: ["Valid chunk content"],
    });

    const badDimServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          maxRetries: 0,
          client: {
            async embedContents(params) {
              return createFakeGeminiResponse(params.contents, {
                dimensions: 1537,
              });
            },
          },
        }),
      }),
    });
    servers.push(badDimServer);

    const badDimRes = await fetch(
      `${badDimServer.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(badDimRes.status, 502);
    assert.equal(harness.chunksByVersion.get(verId)![0]?.embedding, null);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");

    const failingRepo: DocumentsRepository = {
      ...harness.repository,
      async updateVersionChunkEmbeddings() {
        throw new AppError(
          500,
          "EMBEDDING_PERSIST_FAILED",
          "Failed to persist chunk embeddings",
          { persistedInBatch: 0 },
        );
      },
    };

    const dbFailServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: failingRepo,
        embeddingService: createEmbeddingService({
          client: {
            async embedContents(params) {
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(dbFailServer);

    const dbFailRes = await fetch(
      `${dbFailServer.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(dbFailRes.status, 500);
    assert.equal(harness.chunksByVersion.get(verId)![0]?.embedding, null);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");
  });

  it("marks document ready only after extract AND embed complete, and reverts ready to failed if regeneration fails", async () => {
    const harness = createEmbeddingHarness();
    const docId = "27272727-2727-4272-8272-272727272727";
    const verId = "28282828-2828-4282-8282-282828282828";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: ["First extracted chunk", "Second extracted chunk"],
      status: "processing",
    });

    let failEmbed = false;
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          maxRetries: 0,
          client: {
            async embedContents(params) {
              if (failEmbed) {
                throw new ApiError({
                  message: "Upstream unavailable",
                  status: 503,
                });
              }
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(server);

    // Before embedding completes, extracted document must not be marked ready
    assert.equal(harness.documents.get(docId)?.status, "processing");
    assert.equal(harness.versions.get(verId)?.status, "processing");

    // First embedding attempt fails -> transitions to failed (never ready)
    failEmbed = true;
    const failedRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(failedRes.status, 502);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");

    // Retry succeeds -> transitions to ready
    failEmbed = false;
    const okRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(okRes.status, 200);
    assert.equal(harness.documents.get(docId)?.status, "ready");
    assert.equal(harness.versions.get(verId)?.status, "ready");

    // Failed regenerate on an already-ready document transitions away from ready to failed
    failEmbed = true;
    const regenFailRes = await fetch(
      `${server.baseUrl}/api/documents/${docId}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ regenerate: true }),
      },
    );
    assert.equal(regenFailRes.status, 502);
    assert.equal(harness.documents.get(docId)?.status, "failed");
    assert.equal(harness.versions.get(verId)?.status, "failed");
  });

  it("rejects simultaneous embedding requests for the same document version with 409", async () => {
    const harness = createEmbeddingHarness();
    const docId = "25252525-2525-4252-8252-252525252525";
    const verId = "26262626-2626-4262-8262-262626262626";
    await seedDocWithChunks(harness, {
      documentId: docId,
      versionId: verId,
      chunkContents: ["Concurrent chunk"],
    });

    let releaseFirstCall: (() => void) | null = null;

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      documentsService: createDocumentsService({
        storageService: harness.storageService,
        repository: harness.repository,
        embeddingService: createEmbeddingService({
          client: {
            async embedContents(params) {
              if (!releaseFirstCall) {
                return new Promise<EmbedContentResponse>((resolvePromise) => {
                  releaseFirstCall = () =>
                    resolvePromise(createFakeGeminiResponse(params.contents));
                });
              }
              return createFakeGeminiResponse(params.contents);
            },
          },
        }),
      }),
    });
    servers.push(server);

    const p1 = fetch(`${server.baseUrl}/api/documents/${docId}/embed`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });

    for (let i = 0; i < 50 && !releaseFirstCall; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.ok(releaseFirstCall, "Expected first request to reach embedding call");

    const res2 = await fetch(`${server.baseUrl}/api/documents/${docId}/embed`, {
      method: "POST",
      headers: { Authorization: "Bearer token-alice" },
    });
    assert.equal(res2.status, 409);

    releaseFirstCall();
    const res1 = await p1;
    assert.equal(res1.status, 200);
  });
});
