import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ApiError, type EmbedContentResponse } from "@google/genai";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type { DocumentsRepository } from "../src/repositories/documents.repository.js";
import {
  SupabaseSearchRepository,
  type UserScopedRpcClient,
  type VectorSearchRepository,
} from "../src/repositories/search.repository.js";
import {
  createEmbeddingService,
  DEFAULT_EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
  REQUIRED_EMBEDDING_DIMENSIONS,
} from "../src/services/embedding.service.js";
import { createSearchService } from "../src/services/search.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  DocumentRecord,
  DocumentVersionRecord,
} from "../src/types/documents.js";
import type { VectorSearchResponse } from "../src/types/search.js";
import { AppError } from "../src/utils/appError.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const searchMigrationPath = path.resolve(
  __dirname,
  "../../../supabase/migrations/202612110003_vector_similarity_search.sql",
);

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

function makeTopicVector(weights: [number, number, number]): number[] {
  const vec = new Array<number>(REQUIRED_EMBEDDING_DIMENSIONS).fill(0);
  vec[0] = weights[0];
  vec[1] = weights[1];
  vec[2] = weights[2];
  const norm = Math.sqrt(vec[0]! ** 2 + vec[1]! ** 2 + vec[2]! ** 2);
  if (norm > 0) {
    vec[0] = vec[0]! / norm;
    vec[1] = vec[1]! / norm;
    vec[2] = vec[2]! / norm;
  }
  return vec;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

interface SeededChunk {
  id: string;
  documentId: string;
  documentVersionId: string;
  userId: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  embedding: number[] | null;
  embeddingModel: string | null;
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

function createSearchHarness() {
  const documents = new Map<string, DocumentRecord>();
  const versions = new Map<string, DocumentVersionRecord>();
  const chunks: SeededChunk[] = [];

  const documentsRepository = {
    async findDocumentWithVersions(auth: AuthenticatedUser, documentId: string) {
      const doc = documents.get(documentId);
      if (!doc || doc.userId !== auth.userId) {
        return null;
      }
      const docVersions = Array.from(versions.values())
        .filter((v) => v.documentId === documentId && v.userId === auth.userId)
        .sort((a, b) => b.versionNumber - a.versionNumber);
      return { document: doc, versions: docVersions };
    },
  } as unknown as DocumentsRepository;

  const searchRepository: VectorSearchRepository = {
    async matchDocumentChunks(auth, input) {
      const matches = chunks
        .filter((chunk) => {
          if (chunk.userId !== auth.userId) return false;
          const doc = documents.get(chunk.documentId);
          if (!doc || doc.userId !== auth.userId) return false;
          if (!chunk.embedding) return false;
          if (chunk.embeddingModel !== input.embeddingModel) return false;
          if (input.documentId && chunk.documentId !== input.documentId) {
            return false;
          }
          if (input.versionId) {
            if (chunk.documentVersionId !== input.versionId) return false;
          } else {
            if (
              !doc.currentVersionId ||
              chunk.documentVersionId !== doc.currentVersionId
            ) {
              return false;
            }
          }
          return true;
        })
        .map((chunk) => {
          const doc = documents.get(chunk.documentId)!;
          const similarity = cosineSimilarity(
            chunk.embedding!,
            input.queryEmbedding,
          );
          return {
            chunkId: chunk.id,
            documentId: chunk.documentId,
            documentVersionId: chunk.documentVersionId,
            documentTitle: doc.title,
            fileName: doc.fileName,
            chunkIndex: chunk.chunkIndex,
            pageNumber: chunk.pageNumber,
            content: chunk.content,
            embeddingModel: chunk.embeddingModel!,
            similarity,
            citation: {
              documentId: chunk.documentId,
              documentVersionId: chunk.documentVersionId,
              documentTitle: doc.title,
              fileName: doc.fileName,
              pageNumber: chunk.pageNumber,
              chunkIndex: chunk.chunkIndex,
            },
          };
        })
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, input.topK);

      return matches;
    },
  };

  function seedDocument(params: {
    id: string;
    userId: string;
    title: string;
    fileName: string;
    versionId: string;
    versionNumber?: number;
    setCurrent?: boolean;
  }) {
    const now = new Date().toISOString();
    if (!documents.has(params.id)) {
      documents.set(params.id, {
        id: params.id,
        userId: params.userId,
        title: params.title,
        fileName: params.fileName,
        mimeType: "application/pdf",
        fileSizeBytes: 1024,
        storagePath: `${params.userId}/${params.id}/${params.versionId}.pdf`,
        status: "ready",
        currentVersionId: params.setCurrent !== false ? params.versionId : null,
        createdAt: now,
        updatedAt: now,
      });
    } else if (params.setCurrent !== false) {
      const existing = documents.get(params.id)!;
      documents.set(params.id, {
        ...existing,
        currentVersionId: params.versionId,
      });
    }

    versions.set(params.versionId, {
      id: params.versionId,
      documentId: params.id,
      userId: params.userId,
      versionNumber: params.versionNumber ?? 1,
      storagePath: `${params.userId}/${params.id}/${params.versionId}.pdf`,
      fileHash: "hash",
      fileSizeBytes: 1024,
      pageCount: 2,
      status: "ready",
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  return {
    documentsRepository,
    searchRepository,
    chunks,
    seedDocument,
  };
}

describe("Vector similarity search SQL migration verification", () => {
  it("defines match_document_chunks with SECURITY INVOKER, fixed search_path, active-version & user filtering, and strict execute grants", () => {
    const sql = fs.readFileSync(searchMigrationPath, "utf8");
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.match_document_chunks\(/);
    assert.match(sql, /p_query_embedding extensions\.vector\(1536\)/);
    assert.match(sql, /SECURITY INVOKER/);
    assert.match(sql, /SET search_path = public, extensions, pg_temp/);
    assert.match(sql, /OPERATOR\(extensions\.<=>\)/);
    assert.match(sql, /auth\.uid\(\) IS NOT NULL/);
    assert.match(sql, /dc\.user_id = auth\.uid\(\)/);
    assert.match(sql, /dc\.embedding IS NOT NULL/);
    assert.match(sql, /dc\.document_version_id = d\.current_version_id/);
    assert.match(sql, /LIMIT LEAST\(GREATEST\(COALESCE\(p_match_count, 5\), 1\), 20\)/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.match_document_chunks[\s\S]*FROM PUBLIC;/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.match_document_chunks[\s\S]*FROM anon;/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.match_document_chunks[\s\S]*TO authenticated;/);
  });
});

describe("SupabaseSearchRepository unit tests", () => {
  it("calls match_document_chunks RPC with parameterized pgvector literal and sorts descending", async () => {
    const recordedCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const mockClient = {
      async rpc(fn: string, args: Record<string, unknown>) {
        recordedCalls.push({ fn, args });
        return {
          data: [
            {
              chunk_id: "chunk-low",
              document_id: "doc-1",
              document_version_id: "ver-1",
              document_title: "Annual Report",
              file_name: "report.pdf",
              chunk_index: 1,
              page_number: 2,
              content: "Secondary match",
              embedding_model: DEFAULT_EMBEDDING_MODEL,
              similarity: 0.61,
            },
            {
              chunk_id: "chunk-high",
              document_id: "doc-1",
              document_version_id: "ver-1",
              document_title: "Annual Report",
              file_name: "report.pdf",
              chunk_index: 0,
              page_number: 1,
              content: "Best match",
              embedding_model: DEFAULT_EMBEDDING_MODEL,
              similarity: 0.94,
            },
          ],
          error: null,
        };
      },
    } as unknown as UserScopedRpcClient;

    const repo = new SupabaseSearchRepository(() => mockClient);
    const results = await repo.matchDocumentChunks(aliceAuth, {
      queryEmbedding: makeTopicVector([1, 0, 0]),
      topK: 5,
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      documentId: "doc-1",
    });

    assert.equal(recordedCalls.length, 1);
    assert.equal(recordedCalls[0]?.fn, "match_document_chunks");
    assert.equal(typeof recordedCalls[0]?.args.p_query_embedding, "string");
    assert.equal(recordedCalls[0]?.args.p_match_count, 5);
    assert.equal(recordedCalls[0]?.args.p_document_id, "doc-1");
    assert.equal(recordedCalls[0]?.args.p_version_id, null);
    assert.equal(
      recordedCalls[0]?.args.p_embedding_model,
      "gemini-embedding-001",
    );

    assert.equal(results.length, 2);
    assert.equal(results[0]?.chunkId, "chunk-high");
    assert.equal(results[0]?.similarity, 0.94);
    assert.deepEqual(results[0]?.citation, {
      documentId: "doc-1",
      documentVersionId: "ver-1",
      documentTitle: "Annual Report",
      fileName: "report.pdf",
      pageNumber: 1,
      chunkIndex: 0,
    });
  });

  it("throws safe VECTOR_SEARCH_FAILED without leaking raw database errors", async () => {
    const mockClient = {
      async rpc() {
        return {
          data: null,
          error: { message: "secret_pg_internal_rpc_error" },
        };
      },
    } as unknown as UserScopedRpcClient;

    const repo = new SupabaseSearchRepository(() => mockClient);

    await assert.rejects(
      () =>
        repo.matchDocumentChunks(aliceAuth, {
          queryEmbedding: makeTopicVector([1, 0, 0]),
          topK: 5,
          embeddingModel: DEFAULT_EMBEDDING_MODEL,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "VECTOR_SEARCH_FAILED" &&
        !err.message.includes("secret_pg"),
    );
  });
});

describe("POST /api/search integration tests", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("embeds query with RETRIEVAL_QUERY, ranks relevant chunks above unrelated chunks, excludes unembedded & stale-version chunks, and isolates users", async () => {
    const harness = createSearchHarness();
    const docAliceA = "11111111-aaaa-4111-8111-111111111111";
    const docAliceAV1 = "11111111-aaaa-4111-8111-222222222221";
    const docAliceAV2 = "11111111-aaaa-4111-8111-222222222222";
    const docAliceB = "11111111-bbbb-4111-8111-111111111111";
    const docAliceBV1 = "11111111-bbbb-4111-8111-222222222221";
    const docBob = "22222222-cccc-4222-8222-111111111111";
    const docBobV1 = "22222222-cccc-4222-8222-222222222221";

    harness.seedDocument({
      id: docAliceA,
      userId: ALICE_ID,
      title: "Q4 Financial Report",
      fileName: "q4-finance.pdf",
      versionId: docAliceAV1,
      versionNumber: 1,
      setCurrent: true,
    });
    harness.seedDocument({
      id: docAliceA,
      userId: ALICE_ID,
      title: "Q4 Financial Report",
      fileName: "q4-finance.pdf",
      versionId: docAliceAV2,
      versionNumber: 2,
      setCurrent: true,
    });
    harness.seedDocument({
      id: docAliceB,
      userId: ALICE_ID,
      title: "Engineering Playbook",
      fileName: "playbook.pdf",
      versionId: docAliceBV1,
      versionNumber: 1,
      setCurrent: true,
    });
    harness.seedDocument({
      id: docBob,
      userId: BOB_ID,
      title: "Bob Private Doc",
      fileName: "bob.pdf",
      versionId: docBobV1,
      versionNumber: 1,
      setCurrent: true,
    });

    // Query vector will be [1, 0, 0]
    harness.chunks.push(
      // Best match in Alice's active version
      {
        id: "chunk-best",
        documentId: docAliceA,
        documentVersionId: docAliceAV2,
        userId: ALICE_ID,
        chunkIndex: 0,
        pageNumber: 3,
        content: "Q4 revenue grew 42% year over year.",
        embedding: makeTopicVector([0.98, 0.2, 0]),
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
      },
      // Second best match in Alice's second document
      {
        id: "chunk-second",
        documentId: docAliceB,
        documentVersionId: docAliceBV1,
        userId: ALICE_ID,
        chunkIndex: 2,
        pageNumber: 5,
        content: "Deployment revenue checklist and billing SLA.",
        embedding: makeTopicVector([0.75, 0.65, 0]),
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
      },
      // Unrelated chunk
      {
        id: "chunk-unrelated",
        documentId: docAliceA,
        documentVersionId: docAliceAV2,
        userId: ALICE_ID,
        chunkIndex: 1,
        pageNumber: 4,
        content: "Office cafeteria lunch menu for Friday.",
        embedding: makeTopicVector([0, 0, 1]),
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
      },
      // Unembedded chunk (must be excluded)
      {
        id: "chunk-unembedded",
        documentId: docAliceA,
        documentVersionId: docAliceAV2,
        userId: ALICE_ID,
        chunkIndex: 2,
        pageNumber: 6,
        content: "Unembedded Q4 revenue draft.",
        embedding: null,
        embeddingModel: null,
      },
      // Stale v1 chunk with exact match (must NOT contaminate active search)
      {
        id: "chunk-stale-v1",
        documentId: docAliceA,
        documentVersionId: docAliceAV1,
        userId: ALICE_ID,
        chunkIndex: 0,
        pageNumber: 1,
        content: "Superseded v1 Q4 revenue figure.",
        embedding: makeTopicVector([1, 0, 0]),
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
      },
      // Legacy model vector (must NOT be mixed with Gemini search)
      {
        id: "chunk-legacy-model",
        documentId: docAliceA,
        documentVersionId: docAliceAV2,
        userId: ALICE_ID,
        chunkIndex: 3,
        pageNumber: 7,
        content: "Old provider vector.",
        embedding: makeTopicVector([1, 0, 0]),
        embeddingModel: "text-embedding-3-small",
      },
      // Bob's exact match (must NEVER be returned to Alice)
      {
        id: "chunk-bob",
        documentId: docBob,
        documentVersionId: docBobV1,
        userId: BOB_ID,
        chunkIndex: 0,
        pageNumber: 1,
        content: "Bob confidential revenue numbers.",
        embedding: makeTopicVector([1, 0, 0]),
        embeddingModel: DEFAULT_EMBEDDING_MODEL,
      },
    );

    const recordedProviderCalls: Array<{
      taskType: string;
      model: string;
      outputDimensionality: number;
    }> = [];

    const embeddingService = createEmbeddingService({
      client: {
        async embedContents(params) {
          recordedProviderCalls.push({
            taskType: params.taskType,
            model: params.model,
            outputDimensionality: params.outputDimensionality,
          });
          return {
            embeddings: [{ values: makeTopicVector([1, 0, 0]) }],
          } as EmbedContentResponse;
        },
      },
    });

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      searchService: createSearchService({
        embeddingService,
        searchRepository: harness.searchRepository,
        documentsRepository: harness.documentsRepository,
      }),
    });
    servers.push(server);

    // 1. Global search across Alice's documents (ignores client-supplied userId)
    const searchRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "What was Q4 revenue growth?",
        topK: 5,
        userId: BOB_ID,
      }),
    });
    const searchBody = (await searchRes.json()) as {
      success: boolean;
      data: VectorSearchResponse;
    };

    assert.equal(searchRes.status, 200);
    assert.equal(searchBody.success, true);
    assert.equal(recordedProviderCalls.length, 1);
    assert.equal(recordedProviderCalls[0]?.taskType, EMBEDDING_TASK_TYPES.QUERY);
    assert.equal(recordedProviderCalls[0]?.model, "gemini-embedding-001");
    assert.equal(recordedProviderCalls[0]?.outputDimensionality, 1536);

    assert.equal(searchBody.data.topK, 5);
    assert.equal(searchBody.data.totalResults, 3);
    assert.deepEqual(
      searchBody.data.results.map((r) => r.chunkId),
      ["chunk-best", "chunk-second", "chunk-unrelated"],
    );
    assert.ok(
      searchBody.data.results[0]!.similarity >
        searchBody.data.results[1]!.similarity &&
        searchBody.data.results[1]!.similarity >
          searchBody.data.results[2]!.similarity,
    );
    assert.deepEqual(searchBody.data.results[0]?.citation, {
      documentId: docAliceA,
      documentVersionId: docAliceAV2,
      documentTitle: "Q4 Financial Report",
      fileName: "q4-finance.pdf",
      pageNumber: 3,
      chunkIndex: 0,
    });

    // 2. Document filtering + topK=1
    const filteredRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Q4 revenue",
        topK: 1,
        documentId: docAliceB,
      }),
    });
    const filteredBody = (await filteredRes.json()) as {
      data: VectorSearchResponse;
    };
    assert.equal(filteredRes.status, 200);
    assert.equal(filteredBody.data.documentId, docAliceB);
    assert.equal(filteredBody.data.results.length, 1);
    assert.equal(filteredBody.data.results[0]?.chunkId, "chunk-second");

    // 3. Cross-user documentId rejected with 404 without calling Gemini
    const callCountBeforeCrossDoc = recordedProviderCalls.length;
    const crossDocRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "Bob revenue",
        documentId: docBob,
      }),
    });
    assert.equal(crossDocRes.status, 404);
    assert.equal(recordedProviderCalls.length, callCountBeforeCrossDoc);

    // 4. Bob searching only sees Bob's document, never Alice's
    const bobRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-bob",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "revenue" }),
    });
    const bobBody = (await bobRes.json()) as { data: VectorSearchResponse };
    assert.equal(bobRes.status, 200);
    assert.deepEqual(
      bobBody.data.results.map((r) => r.chunkId),
      ["chunk-bob"],
    );
  });

  it("handles empty search results, missing embeddings, invalid inputs, and unauthenticated requests", async () => {
    const harness = createSearchHarness();
    const emptyDocId = "11111111-dddd-4111-8111-111111111111";
    const emptyVerId = "11111111-dddd-4111-8111-222222222221";

    harness.seedDocument({
      id: emptyDocId,
      userId: ALICE_ID,
      title: "Unembedded Doc",
      fileName: "empty.pdf",
      versionId: emptyVerId,
    });
    harness.chunks.push({
      id: "chunk-no-vec",
      documentId: emptyDocId,
      documentVersionId: emptyVerId,
      userId: ALICE_ID,
      chunkIndex: 0,
      pageNumber: 1,
      content: "Not yet embedded",
      embedding: null,
      embeddingModel: null,
    });

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      searchService: createSearchService({
        embeddingService: createEmbeddingService({
          client: {
            async embedContents() {
              return {
                embeddings: [{ values: makeTopicVector([1, 0, 0]) }],
              } as EmbedContentResponse;
            },
          },
        }),
        searchRepository: harness.searchRepository,
        documentsRepository: harness.documentsRepository,
      }),
    });
    servers.push(server);

    // Unauthenticated -> 401
    const unauthRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "hello" }),
    });
    assert.equal(unauthRes.status, 401);

    // Owned doc with only unembedded chunks -> 200 with 0 results
    const emptyRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "hello", documentId: emptyDocId }),
    });
    const emptyBody = (await emptyRes.json()) as {
      data: VectorSearchResponse;
    };
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyBody.data.totalResults, 0);
    assert.deepEqual(emptyBody.data.results, []);

    // Invalid inputs -> 400
    const badPayloads = [
      {},
      { query: "   " },
      { query: "a".repeat(2001) },
      { query: "valid", topK: 0 },
      { query: "valid", topK: 21 },
      { query: "valid", documentId: "not-a-uuid" },
      { query: "valid", versionId: emptyVerId }, // missing documentId
    ];

    for (const payload of badPayloads) {
      const badRes = await fetch(`${server.baseUrl}/api/search`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      assert.equal(
        badRes.status,
        400,
        `Expected 400 for payload ${JSON.stringify(payload)}`,
      );
    }
  });

  it("propagates Gemini rate limits and database RPC errors safely", async () => {
    const harness = createSearchHarness();

    const geminiFailServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      searchService: createSearchService({
        embeddingService: createEmbeddingService({
          maxRetries: 0,
          client: {
            async embedContents() {
              throw new ApiError({ message: "Quota exhausted", status: 429 });
            },
          },
        }),
        searchRepository: harness.searchRepository,
        documentsRepository: harness.documentsRepository,
      }),
    });
    servers.push(geminiFailServer);

    const rateRes = await fetch(`${geminiFailServer.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "test query" }),
    });
    assert.equal(rateRes.status, 429);

    const dbFailServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      searchService: createSearchService({
        embeddingService: createEmbeddingService({
          client: {
            async embedContents() {
              return {
                embeddings: [{ values: makeTopicVector([1, 0, 0]) }],
              } as EmbedContentResponse;
            },
          },
        }),
        searchRepository: {
          async matchDocumentChunks() {
            throw new AppError(
              500,
              "VECTOR_SEARCH_FAILED",
              "Failed to search document chunks",
            );
          },
        },
        documentsRepository: harness.documentsRepository,
      }),
    });
    servers.push(dbFailServer);

    const dbRes = await fetch(`${dbFailServer.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "test query" }),
    });
    assert.equal(dbRes.status, 500);
  });
});
