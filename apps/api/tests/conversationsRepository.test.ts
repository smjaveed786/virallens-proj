import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { logger } from "../src/config/logger.js";
import {
  SupabaseConversationsRepository,
  type UserScopedDbClient,
} from "../src/repositories/conversations.repository.js";
import type { AuthenticatedUser } from "../src/types/auth.js";
import type { ChatCitation, ChatTokenUsage } from "../src/types/chat.js";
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

const bobAuth: AuthenticatedUser = {
  userId: BOB_ID,
  email: "bob@virallens.ai",
  fullName: "Bob",
  role: "authenticated",
  accessToken: "token-bob",
};

interface DbRow {
  [key: string]: unknown;
}

interface MockDbFailure {
  table: "conversations" | "messages";
  op: "insert" | "select" | "update" | "delete";
  code?: string;
  message: string;
  triggerOnInsertCount?: number;
}

function createMockSupabaseHarness(options: {
  ownedDocumentIdsByUser?: Map<string, Set<string>>;
  failures?: MockDbFailure[];
} = {}) {
  const conversations: DbRow[] = [];
  const messages: DbRow[] = [];
  const ownedDocs = options.ownedDocumentIdsByUser ?? new Map<string, Set<string>>();
  const failures = [...(options.failures ?? [])];
  let messageInsertCalls = 0;
  let tick = 1000;

  function nextIso(): string {
    tick += 1000;
    return new Date(1700000000000 + tick).toISOString();
  }

  function consumeFailure(
    table: "conversations" | "messages",
    op: "insert" | "select" | "update" | "delete",
  ): MockDbFailure | null {
    const idx = failures.findIndex((f) => {
      if (f.table !== table || f.op !== op) return false;
      if (
        table === "messages" &&
        op === "insert" &&
        f.triggerOnInsertCount !== undefined &&
        f.triggerOnInsertCount !== messageInsertCalls
      ) {
        return false;
      }
      return true;
    });
    if (idx === -1) return null;
    const [matched] = failures.splice(idx, 1);
    return matched ?? null;
  }

  function getUserClient(accessToken: string): UserScopedDbClient {
    const callerId =
      accessToken === "token-alice"
        ? ALICE_ID
        : accessToken === "token-bob"
          ? BOB_ID
          : "unknown";

    return {
      from(tableName: string) {
        const table = tableName as "conversations" | "messages";
        let op: "insert" | "select" | "update" | "delete" = "select";
        let payload: DbRow | null = null;
        let selectOpts: { count?: string; head?: boolean } | undefined;
        const eqFilters: Array<[string, unknown]> = [];
        const inFilters: Array<[string, unknown[]]> = [];
        const orders: Array<{ column: string; ascending: boolean }> = [];
        let rangeBounds: [number, number] | null = null;
        let limitCount: number | null = null;

        function matchesFilters(row: DbRow): boolean {
          if (row.user_id !== callerId) {
            return false; // Simulate RLS ownership check
          }
          for (const [col, val] of eqFilters) {
            if (row[col] !== val) return false;
          }
          for (const [col, vals] of inFilters) {
            if (!vals.includes(row[col])) return false;
          }
          return true;
        }

        function sortRows(rows: DbRow[]): DbRow[] {
          if (orders.length === 0) return rows;
          return [...rows].sort((a, b) => {
            for (const o of orders) {
              const va = String(a[o.column] ?? "");
              const vb = String(b[o.column] ?? "");
              if (va < vb) return o.ascending ? -1 : 1;
              if (va > vb) return o.ascending ? 1 : -1;
            }
            return 0;
          });
        }

        async function execute(
          mode: "many" | "single" | "maybeSingle",
        ): Promise<{
          data: unknown;
          error: { code?: string; message: string } | null;
          count?: number;
        }> {
          if (table === "messages" && op === "insert") {
            messageInsertCalls += 1;
          }

          const failure = consumeFailure(table, op);
          if (failure) {
            return {
              data: null,
              error: {
                ...(failure.code ? { code: failure.code } : {}),
                message: failure.message,
              },
            };
          }

          const store = table === "conversations" ? conversations : messages;

          if (op === "insert" && payload) {
            if (table === "conversations" && payload.document_id) {
              const userDocs = ownedDocs.get(callerId);
              if (!userDocs || !userDocs.has(String(payload.document_id))) {
                return {
                  data: null,
                  error: {
                    code: "42501",
                    message: "new row violates row-level security policy",
                  },
                };
              }
            }

            if (table === "messages") {
              const parentConv = conversations.find(
                (c) =>
                  c.id === payload?.conversation_id && c.user_id === callerId,
              );
              if (!parentConv) {
                return {
                  data: null,
                  error: {
                    code: "42501",
                    message: "new row violates row-level security policy",
                  },
                };
              }
            }

            const now = nextIso();
            const created: DbRow = {
              id: randomUUID(),
              ...payload,
              created_at: payload.created_at ?? now,
              ...(table === "conversations" ? { updated_at: now } : {}),
            };
            store.push(created);
            return { data: mode === "many" ? [created] : created, error: null };
          }

          if (op === "update" && payload) {
            const matched = store.filter(matchesFilters);
            for (const row of matched) {
              Object.assign(row, payload);
            }
            if (mode === "single") {
              if (matched.length !== 1) {
                return { data: null, error: { code: "PGRST116", message: "0 rows" } };
              }
              return { data: matched[0], error: null };
            }
            if (mode === "maybeSingle") {
              return { data: matched[0] ?? null, error: null };
            }
            return { data: matched, error: null };
          }

          if (op === "delete") {
            const deleted: DbRow[] = [];
            for (let i = store.length - 1; i >= 0; i -= 1) {
              const row = store[i]!;
              if (matchesFilters(row)) {
                deleted.push(row);
                store.splice(i, 1);
                if (table === "conversations") {
                  // Simulate ON DELETE CASCADE on public.messages
                  for (let j = messages.length - 1; j >= 0; j -= 1) {
                    if (messages[j]?.conversation_id === row.id) {
                      messages.splice(j, 1);
                    }
                  }
                }
              }
            }
            if (mode === "maybeSingle") {
              return { data: deleted[0] ?? null, error: null };
            }
            return { data: deleted, error: null };
          }

          // SELECT
          const filtered = sortRows(store.filter(matchesFilters));
          const total = filtered.length;

          if (selectOpts?.head) {
            return { data: null, count: total, error: null };
          }

          let sliced = filtered;
          if (rangeBounds) {
            const [from, to] = rangeBounds;
            if (from > 0 && from >= total) {
              return {
                data: null,
                error: { code: "PGRST103", message: "Requested range not satisfiable" },
              };
            }
            sliced = filtered.slice(from, to + 1);
          } else if (limitCount !== null) {
            sliced = filtered.slice(0, limitCount);
          }

          if (mode === "single") {
            if (sliced.length !== 1) {
              return { data: null, error: { code: "PGRST116", message: "Row count != 1" } };
            }
            return { data: sliced[0], error: null };
          }
          if (mode === "maybeSingle") {
            return { data: sliced[0] ?? null, error: null };
          }

          return { data: sliced, count: total, error: null };
        }

        const builder: Record<string, unknown> = {
          insert(values: DbRow) {
            op = "insert";
            payload = values;
            return builder;
          },
          update(values: DbRow) {
            op = "update";
            payload = values;
            return builder;
          },
          delete() {
            op = "delete";
            return builder;
          },
          select(_cols: string, opts?: { count?: string; head?: boolean }) {
            if (op === "select") {
              selectOpts = opts;
            }
            return builder;
          },
          eq(column: string, value: unknown) {
            eqFilters.push([column, value]);
            return builder;
          },
          in(column: string, values: unknown[]) {
            inFilters.push([column, values]);
            return builder;
          },
          order(column: string, opts?: { ascending?: boolean }) {
            orders.push({ column, ascending: opts?.ascending ?? true });
            return builder;
          },
          range(from: number, to: number) {
            rangeBounds = [from, to];
            return builder;
          },
          limit(n: number) {
            limitCount = n;
            return builder;
          },
          returns() {
            return builder;
          },
          single() {
            return execute("single");
          },
          maybeSingle() {
            return execute("maybeSingle");
          },
          then(
            onFulfilled: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) {
            return execute("many").then(onFulfilled, onRejected);
          },
        };

        return builder;
      },
    } as unknown as UserScopedDbClient;
  }

  return {
    conversations,
    messages,
    repo: new SupabaseConversationsRepository(getUserClient),
  };
}

describe("SupabaseConversationsRepository tests", () => {
  it("creates conversations with strict ownership and rejects unowned documentId with 404", async () => {
    const docId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const otherDocId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const harness = createMockSupabaseHarness({
      ownedDocumentIdsByUser: new Map([[ALICE_ID, new Set([docId])]]),
    });

    const created = await harness.repo.createConversation(aliceAuth, {
      title: "  Q4 Financial Q&A  ",
      documentId: docId,
    });

    assert.equal(created.userId, ALICE_ID);
    assert.equal(created.documentId, docId);
    assert.equal(created.title, "Q4 Financial Q&A");

    const defaultTitle = await harness.repo.createConversation(aliceAuth);
    assert.equal(defaultTitle.title, "New Conversation");
    assert.equal(defaultTitle.documentId, null);

    await assert.rejects(
      () =>
        harness.repo.createConversation(aliceAuth, {
          title: "Cross-user doc attempt",
          documentId: otherDocId,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === "DOCUMENT_NOT_FOUND",
    );
  });

  it("lists conversations ordered by updated_at DESC with pagination and out-of-range handling", async () => {
    const harness = createMockSupabaseHarness();
    const c1 = await harness.repo.createConversation(aliceAuth, { title: "First" });
    const c2 = await harness.repo.createConversation(aliceAuth, { title: "Second" });
    const c3 = await harness.repo.createConversation(aliceAuth, { title: "Third" });
    await harness.repo.createConversation(bobAuth, { title: "Bob Private" });

    // Bump c1 via a message so it moves to the top of updated_at DESC
    await harness.repo.appendMessage(aliceAuth, {
      conversationId: c1.id,
      role: "user",
      content: "Bump c1 to most recent",
    });

    const page1 = await harness.repo.listConversations(aliceAuth, {
      page: 1,
      limit: 2,
    });
    assert.equal(page1.total, 3);
    assert.deepEqual(
      page1.conversations.map((c) => c.id),
      [c1.id, c3.id],
    );

    const page2 = await harness.repo.listConversations(aliceAuth, {
      page: 2,
      limit: 2,
    });
    assert.equal(page2.total, 3);
    assert.deepEqual(
      page2.conversations.map((c) => c.id),
      [c2.id],
    );

    const outOfRange = await harness.repo.listConversations(aliceAuth, {
      page: 5,
      limit: 2,
    });
    assert.equal(outOfRange.total, 3);
    assert.deepEqual(outOfRange.conversations, []);
  });

  it("persists user+assistant turns with citations and tokenUsage, updates updated_at, and returns bounded chronological history", async () => {
    const harness = createMockSupabaseHarness();
    const conv = await harness.repo.createConversation(aliceAuth, {
      title: "Revenue Analysis",
    });
    const originalUpdatedAt = conv.updatedAt;

    const citations: ChatCitation[] = [
      {
        sourceIndex: 1,
        chunkId: "chunk-1",
        documentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        documentVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        documentTitle: "Q4 Report",
        fileName: "q4.pdf",
        pageNumber: 2,
        chunkIndex: 0,
        similarity: 0.91,
      },
    ];
    const tokenUsage: ChatTokenUsage = {
      promptTokenCount: 120,
      candidatesTokenCount: 35,
      totalTokenCount: 155,
    };

    const turn1 = await harness.repo.appendMessagePair(aliceAuth, {
      conversationId: conv.id,
      userContent: "Turn 1 Question",
      assistantContent: "Turn 1 Answer [Source 1]",
      citations,
      tokenUsage,
    });

    assert.equal(turn1.userMessage.role, "user");
    assert.equal(turn1.assistantMessage.role, "assistant");
    assert.deepEqual(turn1.assistantMessage.citations, citations);
    assert.deepEqual(turn1.assistantMessage.tokenUsage, tokenUsage);
    assert.ok(turn1.userMessage.createdAt < turn1.assistantMessage.createdAt);
    assert.notEqual(turn1.conversationUpdatedAt, originalUpdatedAt);

    await harness.repo.appendMessagePair(aliceAuth, {
      conversationId: conv.id,
      userContent: "Turn 2 Question",
      assistantContent: "Turn 2 Answer",
    });
    await harness.repo.appendMessagePair(aliceAuth, {
      conversationId: conv.id,
      userContent: "Turn 3 Question",
      assistantContent: "Turn 3 Answer",
    });

    // Request bounded history of latest 3 messages -> Turn 2 Answer, Turn 3 Question, Turn 3 Answer in chronological order
    const boundedHistory = await harness.repo.listMessages(aliceAuth, {
      conversationId: conv.id,
      limit: 3,
    });
    assert.deepEqual(
      boundedHistory.map((m) => m.content),
      ["Turn 2 Answer", "Turn 3 Question", "Turn 3 Answer"],
    );
  });

  it("prevents cross-user access across read, append, and delete, and cascades deleted messages", async () => {
    const harness = createMockSupabaseHarness();
    const aliceConv = await harness.repo.createConversation(aliceAuth, {
      title: "Alice Secret Thread",
    });
    await harness.repo.appendMessagePair(aliceAuth, {
      conversationId: aliceConv.id,
      userContent: "Alice question",
      assistantContent: "Alice answer",
    });

    // Bob cannot find, list messages, append, or delete Alice's conversation
    assert.equal(
      await harness.repo.findConversationById(bobAuth, aliceConv.id),
      null,
    );

    await assert.rejects(
      () =>
        harness.repo.listMessages(bobAuth, {
          conversationId: aliceConv.id,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === "CONVERSATION_NOT_FOUND",
    );

    await assert.rejects(
      () =>
        harness.repo.appendMessagePair(bobAuth, {
          conversationId: aliceConv.id,
          userContent: "Hijack",
          assistantContent: "Hijack",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === "CONVERSATION_NOT_FOUND",
    );

    await assert.rejects(
      () => harness.repo.deleteConversation(bobAuth, aliceConv.id),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 404 &&
        err.code === "CONVERSATION_NOT_FOUND",
    );

    assert.equal(harness.messages.length, 2);

    // Alice deletes her conversation -> cascades messages
    await harness.repo.deleteConversation(aliceAuth, aliceConv.id);
    assert.equal(harness.conversations.length, 0);
    assert.equal(harness.messages.length, 0);
  });

  it("handles partial message-pair persistence rollback cleanly and exposes rollback failures", async () => {
    // 1. Assistant insert fails -> rolls back user message
    const partialHarness = createMockSupabaseHarness({
      failures: [
        {
          table: "messages",
          op: "insert",
          triggerOnInsertCount: 2,
          message: "secret_pg_assistant_insert_error",
        },
      ],
    });
    const conv1 = await partialHarness.repo.createConversation(aliceAuth);

    await assert.rejects(
      () =>
        partialHarness.repo.appendMessagePair(aliceAuth, {
          conversationId: conv1.id,
          userContent: "User Q",
          assistantContent: "Assistant A",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "MESSAGE_PERSIST_FAILED" &&
        !err.message.includes("secret_pg"),
    );
    assert.equal(partialHarness.messages.length, 0);

    // 2. Assistant insert fails AND rollback delete fails -> surfaces MESSAGE_PERSIST_ROLLBACK_FAILED
    const rollbackFailHarness = createMockSupabaseHarness({
      failures: [
        {
          table: "messages",
          op: "insert",
          triggerOnInsertCount: 2,
          message: "secret_pg_insert_fail",
        },
        {
          table: "messages",
          op: "delete",
          message: "secret_pg_rollback_delete_fail",
        },
      ],
    });
    const conv2 = await rollbackFailHarness.repo.createConversation(aliceAuth);

    await assert.rejects(
      () =>
        rollbackFailHarness.repo.appendMessagePair(aliceAuth, {
          conversationId: conv2.id,
          userContent: "User Q",
          assistantContent: "Assistant A",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "MESSAGE_PERSIST_ROLLBACK_FAILED" &&
        !err.message.includes("secret_pg"),
    );

    // 3. updated_at bump fails -> rolls back both user and assistant messages
    const touchFailHarness = createMockSupabaseHarness({
      failures: [
        {
          table: "conversations",
          op: "update",
          message: "secret_pg_update_fail",
        },
      ],
    });
    const conv3 = await touchFailHarness.repo.createConversation(aliceAuth);

    await assert.rejects(
      () =>
        touchFailHarness.repo.appendMessagePair(aliceAuth, {
          conversationId: conv3.id,
          userContent: "User Q",
          assistantContent: "Assistant A",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 500 &&
        err.code === "CONVERSATION_UPDATE_FAILED" &&
        !err.message.includes("secret_pg"),
    );
    assert.equal(touchFailHarness.messages.length, 0);
  });

  it("validates inputs and never exposes raw Supabase errors or message contents in logs", async () => {
    const harness = createMockSupabaseHarness({
      failures: [
        {
          table: "conversations",
          op: "select",
          message: "secret_postgres_table_violation",
        },
      ],
    });

    await assert.rejects(
      () => harness.repo.createConversation(aliceAuth, { title: "   " }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "VALIDATION_ERROR",
    );

    await assert.rejects(
      () => harness.repo.findConversationById(aliceAuth, "not-a-uuid"),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "VALIDATION_ERROR",
    );

    await assert.rejects(
      () =>
        harness.repo.listConversations(aliceAuth, { page: 0, limit: 10 }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "VALIDATION_ERROR",
    );

    await assert.rejects(
      () =>
        harness.repo.appendMessagePair(aliceAuth, {
          conversationId: "11111111-1111-4111-8111-111111111111",
          userContent: "   ",
          assistantContent: "ok",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "VALIDATION_ERROR",
    );

    const logged: string[] = [];
    const origError = logger.error.bind(logger);
    logger.error = ((...args: unknown[]) => {
      logged.push(JSON.stringify(args));
      return origError(...(args as Parameters<typeof origError>));
    }) as typeof logger.error;

    try {
      await assert.rejects(
        () =>
          harness.repo.findConversationById(
            aliceAuth,
            "11111111-1111-4111-8111-111111111111",
          ),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 500 &&
          err.code === "CONVERSATION_FETCH_FAILED" &&
          !err.message.includes("secret_postgres"),
      );
    } finally {
      logger.error = origError;
    }

    assert.ok(logged.some((l) => l.includes("CONVERSATION_FETCH_FAILED") || l.includes("Failed to fetch conversation")));
  });
});
