import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type {
  AppendMessageInput,
  AppendMessagePairInput,
  ConversationsRepository,
  CreateConversationInput,
  ListConversationsInput,
  ListMessagesInput,
} from "../src/repositories/conversations.repository.js";
import type { DocumentsRepository } from "../src/repositories/documents.repository.js";
import { createChatService } from "../src/services/chat.service.js";
import type { ChatGenerationService } from "../src/services/chatGeneration.service.js";
import type { SearchService } from "../src/services/search.service.js";
import type { AuthenticatedUser, TokenVerifier } from "../src/types/auth.js";
import type {
  ConversationRecord,
  GenerateChatInput,
  GenerateChatResult,
  MessageRecord,
} from "../src/types/chat.js";
import type {
  DocumentRecord,
  DocumentVersionRecord,
} from "../src/types/documents.js";
import type {
  SearchResultChunk,
  VectorSearchResponse,
} from "../src/types/search.js";
import { AppError } from "../src/utils/appError.js";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";
const DOC_ALICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_ALICE_VER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-111111111111";
const DOC_ALICE_2_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC_ALICE_2_VER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-111111111111";
const DOC_BOB_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DOC_BOB_VER_ID = "cccccccc-cccc-4ccc-8ccc-111111111111";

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
  throw new AppError(401, "INVALID_TOKEN", "Invalid authentication token");
};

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

function createChatApiHarness(options?: {
  chunksByDocId?: Record<string, SearchResultChunk[]>;
  generateImpl?: (input: GenerateChatInput) => Promise<GenerateChatResult>;
}) {
  const documents = new Map<string, DocumentRecord>([
    [
      DOC_ALICE_ID,
      {
        id: DOC_ALICE_ID,
        userId: ALICE_ID,
        title: "ViralLens Architecture",
        fileName: "architecture.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 2048,
        storagePath: `${ALICE_ID}/${DOC_ALICE_ID}/${DOC_ALICE_VER_ID}.pdf`,
        status: "ready",
        currentVersionId: DOC_ALICE_VER_ID,
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ],
    [
      DOC_ALICE_2_ID,
      {
        id: DOC_ALICE_2_ID,
        userId: ALICE_ID,
        title: "ViralLens Security",
        fileName: "security.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 1024,
        storagePath: `${ALICE_ID}/${DOC_ALICE_2_ID}/${DOC_ALICE_2_VER_ID}.pdf`,
        status: "ready",
        currentVersionId: DOC_ALICE_2_VER_ID,
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ],
    [
      DOC_BOB_ID,
      {
        id: DOC_BOB_ID,
        userId: BOB_ID,
        title: "Bob Private Notes",
        fileName: "bob-notes.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 512,
        storagePath: `${BOB_ID}/${DOC_BOB_ID}/${DOC_BOB_VER_ID}.pdf`,
        status: "ready",
        currentVersionId: DOC_BOB_VER_ID,
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:00.000Z",
      },
    ],
  ]);

  const versions = new Map<string, DocumentVersionRecord>([
    [
      DOC_ALICE_VER_ID,
      {
        id: DOC_ALICE_VER_ID,
        documentId: DOC_ALICE_ID,
        userId: ALICE_ID,
        versionNumber: 1,
        storagePath: `${ALICE_ID}/${DOC_ALICE_ID}/${DOC_ALICE_VER_ID}.pdf`,
        fileHash: "hash-a1",
        fileSizeBytes: 2048,
        pageCount: 3,
        status: "ready",
        errorMessage: null,
        createdAt: "2026-12-11T00:00:00.000Z",
        extractedAt: "2026-12-11T00:01:00.000Z",
      },
    ],
    [
      DOC_ALICE_2_VER_ID,
      {
        id: DOC_ALICE_2_VER_ID,
        documentId: DOC_ALICE_2_ID,
        userId: ALICE_ID,
        versionNumber: 1,
        storagePath: `${ALICE_ID}/${DOC_ALICE_2_ID}/${DOC_ALICE_2_VER_ID}.pdf`,
        fileHash: "hash-a2",
        fileSizeBytes: 1024,
        pageCount: 2,
        status: "ready",
        errorMessage: null,
        createdAt: "2026-12-11T00:00:00.000Z",
        extractedAt: "2026-12-11T00:01:00.000Z",
      },
    ],
    [
      DOC_BOB_VER_ID,
      {
        id: DOC_BOB_VER_ID,
        documentId: DOC_BOB_ID,
        userId: BOB_ID,
        versionNumber: 1,
        storagePath: `${BOB_ID}/${DOC_BOB_ID}/${DOC_BOB_VER_ID}.pdf`,
        fileHash: "hash-b1",
        fileSizeBytes: 512,
        pageCount: 1,
        status: "ready",
        errorMessage: null,
        createdAt: "2026-12-11T00:00:00.000Z",
        extractedAt: "2026-12-11T00:01:00.000Z",
      },
    ],
  ]);

  const conversations = new Map<string, ConversationRecord>();
  const messages: MessageRecord[] = [];
  let timeCounter = 0;

  function nextIsoTimestamp(): string {
    timeCounter += 1;
    return new Date(Date.UTC(2026, 11, 11, 12, 0, timeCounter)).toISOString();
  }

  const defaultChunksByDocId: Record<string, SearchResultChunk[]> = options?.chunksByDocId ?? {
    [DOC_ALICE_ID]: [
      {
        chunkId: "10000000-0000-4000-8000-000000000001",
        documentId: DOC_ALICE_ID,
        documentVersionId: DOC_ALICE_VER_ID,
        documentTitle: "ViralLens Architecture",
        fileName: "architecture.pdf",
        pageNumber: 2,
        chunkIndex: 1,
        content:
          "ViralLens uses Supabase pgvector with 1536-dimensional Gemini embeddings.",
        tokenCount: 12,
        similarity: 0.94,
      },
      {
        chunkId: "10000000-0000-4000-8000-000000000002",
        documentId: DOC_ALICE_ID,
        documentVersionId: DOC_ALICE_VER_ID,
        documentTitle: "ViralLens Architecture",
        fileName: "architecture.pdf",
        pageNumber: 3,
        chunkIndex: 2,
        content:
          "Row Level Security isolates user conversations and document chunks.",
        tokenCount: 11,
        similarity: 0.87,
      },
    ],
  };

  const documentsRepository = {
    async findDocumentWithVersions(auth: AuthenticatedUser, documentId: string) {
      const doc = documents.get(documentId);
      if (!doc || doc.userId !== auth.userId) {
        return null;
      }
      const docVersions = Array.from(versions.values()).filter(
        (v) => v.documentId === documentId && v.userId === auth.userId,
      );
      return { document: doc, versions: docVersions };
    },
  } as unknown as DocumentsRepository;

  const conversationsRepository: ConversationsRepository = {
    async createConversation(
      auth: AuthenticatedUser,
      input: CreateConversationInput = {},
    ): Promise<ConversationRecord> {
      const now = nextIsoTimestamp();
      const record: ConversationRecord = {
        id: randomUUID(),
        userId: auth.userId,
        documentId: input.documentId ?? null,
        title: input.title ?? "New Conversation",
        createdAt: now,
        updatedAt: now,
      };
      conversations.set(record.id, record);
      return record;
    },

    async findConversationById(
      auth: AuthenticatedUser,
      conversationId: string,
    ): Promise<ConversationRecord | null> {
      const record = conversations.get(conversationId);
      if (!record || record.userId !== auth.userId) {
        return null;
      }
      return record;
    },

    async listConversations(
      auth: AuthenticatedUser,
      input: ListConversationsInput,
    ): Promise<{ conversations: ConversationRecord[]; total: number }> {
      const owned = Array.from(conversations.values())
        .filter((c) => c.userId === auth.userId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const offset = (input.page - 1) * input.limit;
      return {
        conversations: owned.slice(offset, offset + input.limit),
        total: owned.length,
      };
    },

    async listMessages(
      auth: AuthenticatedUser,
      input: ListMessagesInput,
    ): Promise<MessageRecord[]> {
      const limit = input.limit ?? 20;
      const owned = messages
        .filter(
          (m) => m.conversationId === input.conversationId && m.userId === auth.userId,
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return owned.slice(Math.max(0, owned.length - limit));
    },

    async appendMessage(
      auth: AuthenticatedUser,
      input: AppendMessageInput,
    ): Promise<{ message: MessageRecord; conversationUpdatedAt: string }> {
      const conv = conversations.get(input.conversationId);
      if (!conv || conv.userId !== auth.userId) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found",
        );
      }
      const createdAt = nextIsoTimestamp();
      const message: MessageRecord = {
        id: randomUUID(),
        conversationId: input.conversationId,
        userId: auth.userId,
        role: input.role,
        content: input.content,
        citations: input.citations ?? [],
        tokenUsage: input.tokenUsage ?? null,
        createdAt,
      };
      messages.push(message);
      const updated = { ...conv, updatedAt: nextIsoTimestamp() };
      conversations.set(conv.id, updated);
      return { message, conversationUpdatedAt: updated.updatedAt };
    },

    async appendMessagePair(
      auth: AuthenticatedUser,
      input: AppendMessagePairInput,
    ): Promise<{
      userMessage: MessageRecord;
      assistantMessage: MessageRecord;
      conversationUpdatedAt: string;
    }> {
      const userRes = await this.appendMessage(auth, {
        conversationId: input.conversationId,
        role: "user",
        content: input.userContent,
      });
      const assistantRes = await this.appendMessage(auth, {
        conversationId: input.conversationId,
        role: "assistant",
        content: input.assistantContent,
        citations: input.citations ?? [],
        tokenUsage: input.tokenUsage ?? null,
      });
      return {
        userMessage: userRes.message,
        assistantMessage: assistantRes.message,
        conversationUpdatedAt: assistantRes.conversationUpdatedAt,
      };
    },

    async deleteConversation(
      auth: AuthenticatedUser,
      conversationId: string,
    ): Promise<void> {
      const conv = conversations.get(conversationId);
      if (!conv || conv.userId !== auth.userId) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found",
        );
      }
      conversations.delete(conversationId);
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        if (messages[i]!.conversationId === conversationId) {
          messages.splice(i, 1);
        }
      }
    },
  };

  const searchService: SearchService = {
    async searchDocuments(auth, input): Promise<VectorSearchResponse> {
      let candidates: SearchResultChunk[] = [];
      if (input.documentId) {
        const doc = documents.get(input.documentId);
        if (!doc || doc.userId !== auth.userId) {
          throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
        }
        candidates = defaultChunksByDocId[input.documentId] ?? [];
      } else {
        for (const doc of documents.values()) {
          if (doc.userId === auth.userId) {
            candidates.push(...(defaultChunksByDocId[doc.id] ?? []));
          }
        }
      }
      const results = candidates.slice(0, input.topK ?? 5);
      return {
        query: input.query,
        topK: input.topK ?? 5,
        model: "gemini-embedding-001",
        totalResults: results.length,
        results,
      };
    },
  };

  let generateCallCount = 0;
  const chatGenerationService: ChatGenerationService = {
    async generateAnswer(input: GenerateChatInput): Promise<GenerateChatResult> {
      generateCallCount += 1;
      if (options?.generateImpl) {
        return options.generateImpl(input);
      }
      return {
        text: "ViralLens stores 1536-dimensional Gemini embeddings in pgvector [Source 1] and isolates access via RLS [Source 2].",
        model: "gemini-3.5-flash-lite",
        usage: {
          promptTokenCount: 120,
          candidatesTokenCount: 28,
          totalTokenCount: 148,
        },
        finishReason: "STOP",
      };
    },
  };

  const chatService = createChatService({
    conversationsRepository,
    documentsRepository,
    searchService,
    chatGenerationService,
  });

  return {
    chatService,
    conversationsRepository,
    conversations,
    messages,
    getGenerateCallCount: () => generateCallCount,
  };
}

describe("Chat and Conversations HTTP API", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("rejects unauthenticated requests with 401 on all chat and conversation endpoints", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
    });
    servers.push(server);

    const convId = randomUUID();
    const responses = await Promise.all([
      fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Hello" }),
      }),
      fetch(`${server.baseUrl}/api/conversations`),
      fetch(`${server.baseUrl}/api/conversations/${convId}`),
      fetch(`${server.baseUrl}/api/conversations/${convId}`, {
        method: "DELETE",
      }),
    ]);

    for (const res of responses) {
      assert.equal(res.status, 401);
      const body = (await res.json()) as {
        success: boolean;
        error: { code: string };
      };
      assert.equal(body.success, false);
      assert.equal(body.error.code, "UNAUTHORIZED");
    }
  });

  it("creates a new conversation via POST /api/chat, continues it, and strips internal userId", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
    });
    servers.push(server);

    // First turn: include spoofed userId to verify server ignores it and derives from JWT.
    const firstRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId: BOB_ID,
        user_id: BOB_ID,
        documentId: DOC_ALICE_ID,
        message: "How does ViralLens store embeddings?",
        topK: 4,
      }),
    });

    assert.equal(firstRes.status, 200);
    const firstJson = (await firstRes.json()) as {
      success: boolean;
      data: {
        conversationId: string;
        conversation: Record<string, unknown>;
        answer: string;
        userMessage: Record<string, unknown>;
        assistantMessage: Record<string, unknown>;
        citations: Array<{ sourceIndex: number; pageNumber: number | null; fileName: string }>;
        insufficientContext: boolean;
        retrieval: { topK: number; chunksRetrieved: number };
        generation: { model: string };
      };
    };

    assert.equal(firstJson.success, true);
    assert.equal(firstJson.data.insufficientContext, false);
    assert.equal(firstJson.data.citations.length, 2);
    assert.equal(firstJson.data.citations[0]?.pageNumber, 2);
    assert.equal(firstJson.data.citations[0]?.fileName, "architecture.pdf");
    assert.equal(firstJson.data.retrieval.topK, 4);
    assert.equal("userId" in firstJson.data.conversation, false);
    assert.equal("userId" in firstJson.data.userMessage, false);
    assert.equal("userId" in firstJson.data.assistantMessage, false);

    // Verify stored ownership belongs strictly to Alice, not spoofed Bob.
    const savedConv = harness.conversations.get(firstJson.data.conversationId);
    assert.ok(savedConv);
    assert.equal(savedConv.userId, ALICE_ID);

    // Second turn continuing the existing conversation
    const secondRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conversationId: firstJson.data.conversationId,
        message: "What enforces user isolation?",
      }),
    });

    assert.equal(secondRes.status, 200);
    const secondJson = (await secondRes.json()) as {
      success: boolean;
      data: { conversationId: string };
    };
    assert.equal(secondJson.data.conversationId, firstJson.data.conversationId);
    assert.equal(harness.messages.length, 4);
  });

  it("validates chat body, UUID params, and pagination parameters with 400", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
    });
    servers.push(server);

    const badChatBodies = [
      {},
      { message: "   " },
      { message: "x".repeat(2001) },
      { message: "Valid?", conversationId: "not-a-uuid" },
      { message: "Valid?", documentId: "not-a-uuid" },
      { message: "Valid?", versionId: DOC_ALICE_VER_ID }, // standalone versionId
      { message: "Valid?", topK: 0 },
      { message: "Valid?", topK: 21 },
    ];

    for (const payload of badChatBodies) {
      const res = await fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400);
      const body = (await res.json()) as { error: { code: string } };
      assert.equal(body.error.code, "VALIDATION_ERROR");
    }

    const badConvRequests = [
      fetch(`${server.baseUrl}/api/conversations?page=0`, {
        headers: { Authorization: "Bearer token-alice" },
      }),
      fetch(`${server.baseUrl}/api/conversations?limit=101`, {
        headers: { Authorization: "Bearer token-alice" },
      }),
      fetch(`${server.baseUrl}/api/conversations/not-a-uuid`, {
        headers: { Authorization: "Bearer token-alice" },
      }),
      fetch(
        `${server.baseUrl}/api/conversations/${randomUUID()}?limit=101`,
        {
          headers: { Authorization: "Bearer token-alice" },
        },
      ),
      fetch(`${server.baseUrl}/api/conversations/not-a-uuid`, {
        method: "DELETE",
        headers: { Authorization: "Bearer token-alice" },
      }),
    ];

    const convResponses = await Promise.all(badConvRequests);
    for (const res of convResponses) {
      assert.equal(res.status, 400);
    }
  });

  it("enforces cross-user conversation and document isolation with 404", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
    });
    servers.push(server);

    const createRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        documentId: DOC_ALICE_ID,
        message: "Summarize embeddings",
      }),
    });
    assert.equal(createRes.status, 200);
    const created = (await createRes.json()) as {
      data: { conversationId: string };
    };
    const aliceConvId = created.data.conversationId;

    const bobCrossUserAttempts = await Promise.all([
      fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-bob",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          conversationId: aliceConvId,
          message: "Leak Alice conversation",
        }),
      }),
      fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-bob",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: DOC_ALICE_ID,
          message: "Search Alice document",
        }),
      }),
      fetch(`${server.baseUrl}/api/conversations/${aliceConvId}`, {
        headers: { Authorization: "Bearer token-bob" },
      }),
      fetch(`${server.baseUrl}/api/conversations/${aliceConvId}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer token-bob" },
      }),
    ]);

    for (const res of bobCrossUserAttempts) {
      assert.equal(res.status, 404);
    }

    // Alice's conversation must still exist cleanly
    const aliceGet = await fetch(
      `${server.baseUrl}/api/conversations/${aliceConvId}`,
      {
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(aliceGet.status, 200);
  });

  it("lists paginated conversations ordered by updatedAt DESC, retrieves bounded history, and deletes cleanly", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
    });
    servers.push(server);

    const convIds: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const res = await fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: DOC_ALICE_ID,
          message: `Question ${i}`,
        }),
      });
      assert.equal(res.status, 200);
      const json = (await res.json()) as { data: { conversationId: string } };
      convIds.push(json.data.conversationId);
    }

    // Bob's conversation should not appear in Alice's list
    const bobRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-bob",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message: "Bob query" }),
    });
    assert.equal(bobRes.status, 200);

    // Page 1, limit 2
    const page1Res = await fetch(
      `${server.baseUrl}/api/conversations?page=1&limit=2`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as {
      data: {
        conversations: Array<{ id: string } & Record<string, unknown>>;
        pagination: {
          page: number;
          limit: number;
          total: number;
          totalPages: number;
          hasNextPage: boolean;
          hasPreviousPage: boolean;
        };
      };
    };
    assert.equal(page1.data.conversations.length, 2);
    assert.equal(page1.data.conversations[0]?.id, convIds[2]);
    assert.equal(page1.data.conversations[1]?.id, convIds[1]);
    assert.equal("userId" in page1.data.conversations[0]!, false);
    assert.deepEqual(page1.data.pagination, {
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    // Add a second exchange to convIds[0] (4 messages total), then query with ?limit=2
    await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        conversationId: convIds[0],
        message: "Follow-up on Question 1",
      }),
    });

    const historyRes = await fetch(
      `${server.baseUrl}/api/conversations/${convIds[0]}?limit=2`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(historyRes.status, 200);
    const historyJson = (await historyRes.json()) as {
      data: {
        conversation: { id: string } & Record<string, unknown>;
        messages: Array<
          { role: string; content: string } & Record<string, unknown>
        >;
      };
    };
    assert.equal(historyJson.data.messages.length, 2);
    assert.equal(historyJson.data.messages[0]?.role, "user");
    assert.equal(
      historyJson.data.messages[0]?.content,
      "Follow-up on Question 1",
    );
    assert.equal(historyJson.data.messages[1]?.role, "assistant");
    assert.equal("userId" in historyJson.data.messages[0]!, false);

    // Delete conversation
    const deleteRes = await fetch(
      `${server.baseUrl}/api/conversations/${convIds[0]}`,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(deleteRes.status, 200);
    const deleteJson = (await deleteRes.json()) as {
      data: { deletedConversationId: string };
    };
    assert.equal(deleteJson.data.deletedConversationId, convIds[0]);

    const afterDeleteGet = await fetch(
      `${server.baseUrl}/api/conversations/${convIds[0]}`,
      { headers: { Authorization: "Bearer token-alice" } },
    );
    assert.equal(afterDeleteGet.status, 404);

    const repeatDelete = await fetch(
      `${server.baseUrl}/api/conversations/${convIds[0]}`,
      {
        method: "DELETE",
        headers: { Authorization: "Bearer token-alice" },
      },
    );
    assert.equal(repeatDelete.status, 404);
  });

  it("handles insufficient context without calling Gemini and maps provider errors safely", async () => {
    // 1. Empty retrieval -> insufficientContext: true
    const emptyHarness = createChatApiHarness({
      chunksByDocId: {
        [DOC_ALICE_2_ID]: [],
      },
    });
    const emptyServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: emptyHarness.chatService,
      conversationsRepository: emptyHarness.conversationsRepository,
    });
    servers.push(emptyServer);

    const emptyRes = await fetch(`${emptyServer.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        documentId: DOC_ALICE_2_ID,
        message: "Anything in this empty doc?",
      }),
    });
    assert.equal(emptyRes.status, 200);
    const emptyJson = (await emptyRes.json()) as {
      data: {
        insufficientContext: boolean;
        citations: unknown[];
      };
    };
    assert.equal(emptyJson.data.insufficientContext, true);
    assert.deepEqual(emptyJson.data.citations, []);
    assert.equal(emptyHarness.getGenerateCallCount(), 0);

    // 2. Gemini failures (rate limit, timeout, empty response) -> safe errors without leaking internals
    const providerFailures = [
      {
        error: new AppError(
          429,
          "CHAT_RATE_LIMITED",
          "AI chat service is temporarily rate-limited",
        ),
        expectedStatus: 429,
        expectedCode: "CHAT_RATE_LIMITED",
      },
      {
        error: new AppError(
          504,
          "CHAT_TIMEOUT",
          "AI chat generation timed out",
        ),
        expectedStatus: 504,
        expectedCode: "CHAT_TIMEOUT",
      },
      {
        error: new AppError(
          502,
          "CHAT_EMPTY_RESPONSE",
          "AI chat service returned an empty response",
        ),
        expectedStatus: 502,
        expectedCode: "CHAT_EMPTY_RESPONSE",
      },
    ];

    let failureIndex = 0;
    const errorHarness = createChatApiHarness({
      generateImpl: async () => {
        const entry = providerFailures[failureIndex]!;
        failureIndex += 1;
        throw entry.error;
      },
    });
    const errorServer = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: errorHarness.chatService,
      conversationsRepository: errorHarness.conversationsRepository,
    });
    servers.push(errorServer);

    for (const expected of providerFailures) {
      const res = await fetch(`${errorServer.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: DOC_ALICE_ID,
          message: "Will trigger provider error",
        }),
      });
      assert.equal(res.status, expected.expectedStatus);
      const rawText = await res.text();
      const parsed = JSON.parse(rawText) as {
        success: boolean;
        error: { code: string; message: string };
      };
      assert.equal(parsed.success, false);
      assert.equal(parsed.error.code, expected.expectedCode);
      assert.equal(rawText.includes("token-alice"), false);
      assert.equal(rawText.includes("GEMINI"), false);
      assert.equal(rawText.includes("stack"), false);
    }
  });

  it("enforces per-user rate limiting on POST /api/chat", async () => {
    const harness = createChatApiHarness();
    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      chatService: harness.chatService,
      conversationsRepository: harness.conversationsRepository,
      enableRateLimiting: true,
      chatRateLimitOptions: { windowMs: 60_000, limit: 2 },
    });
    servers.push(server);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${server.baseUrl}/api/chat`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          documentId: DOC_ALICE_ID,
          message: `Allowed turn ${i + 1}`,
        }),
      });
      assert.equal(res.status, 200);
    }

    const throttledRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        documentId: DOC_ALICE_ID,
        message: "Third turn exceeds quota",
      }),
    });
    assert.equal(throttledRes.status, 429);
    const throttledBody = (await throttledRes.json()) as {
      success: boolean;
      error: { code: string };
    };
    assert.equal(throttledBody.success, false);
    assert.equal(throttledBody.error.code, "RATE_LIMIT_EXCEEDED");

    // Bob's quota is isolated per authenticated userId
    const bobRes = await fetch(`${server.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-bob",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        documentId: DOC_BOB_ID,
        message: "Bob first turn succeeds",
      }),
    });
    assert.equal(bobRes.status, 200);
  });
});
