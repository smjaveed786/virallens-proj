import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import {
  DEFAULT_CHAT_RATE_LIMIT,
  DEFAULT_EMBED_RATE_LIMIT,
  DEFAULT_EXTRACT_RATE_LIMIT,
  DEFAULT_SEARCH_RATE_LIMIT,
  DEFAULT_UPLOAD_RATE_LIMIT,
} from "../src/middleware/rateLimit.js";
import type { DocumentsService } from "../src/services/documents.service.js";
import type { SearchService } from "../src/services/search.service.js";
import type { TokenVerifier } from "../src/types/auth.js";
import { AppError } from "../src/utils/appError.js";

const ALICE_ID = "11111111-1111-4111-8111-111111111111";
const BOB_ID = "22222222-2222-4222-8222-222222222222";
const DOC_ALICE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC_ALICE_VER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-111111111111";
const DOC_BOB_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DOC_BOB_VER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-111111111111";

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

async function startRateLimitTestServer(
  options: Omit<CreateAppOptions, "enableRequestLogging"> = {},
): Promise<TestServer> {
  const app = createApp({
    enableRequestLogging: false,
    enableRateLimiting: true,
    tokenVerifier: multiUserVerifier,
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

function createRateLimitStubServices(): {
  documentsService: DocumentsService;
  searchService: SearchService;
} {
  const notUsed = async (): Promise<never> => {
    throw new Error("Unexpected method call in rate limit test");
  };

  const documentsService: DocumentsService = {
    uploadPdfDocument: notUsed,
    listDocuments: notUsed,
    getDownloadUrl: notUsed,
    deleteDocument: notUsed,
    listDocumentChunks: notUsed,
    async extractDocumentText(auth, documentId) {
      const versionId =
        auth.userId === ALICE_ID ? DOC_ALICE_VER_ID : DOC_BOB_VER_ID;
      return {
        documentId,
        versionId,
        status: "ready",
        extraction: {
          totalPages: 1,
          totalCharacters: 42,
          pages: [
            {
              pageNumber: 1,
              text: "Sample extracted PDF content for test.",
              characterCount: 42,
            },
          ],
        },
        chunking: {
          chunkCount: 1,
          chunkSize: 1000,
          chunkOverlap: 150,
        },
      };
    },
    async embedDocumentChunks(auth, documentId) {
      const versionId =
        auth.userId === ALICE_ID ? DOC_ALICE_VER_ID : DOC_BOB_VER_ID;
      return {
        documentId,
        versionId,
        model: "gemini-embedding-001",
        dimensions: 1536,
        totalChunks: 1,
        embeddedChunks: 1,
        skippedChunks: 0,
        failedChunks: 0,
        batchesProcessed: 1,
        regenerated: false,
        status: "completed",
      };
    },
  };

  const searchService: SearchService = {
    async searchDocuments(_auth, input) {
      return {
        query: input.query,
        topK: input.topK ?? 5,
        model: "gemini-embedding-001",
        dimensions: 1536,
        documentId: input.documentId ?? null,
        versionId: input.versionId ?? null,
        totalResults: 0,
        results: [],
      };
    },
  };

  return { documentsService, searchService };
}

function assertRateLimitErrorResponse(
  rawText: string,
  expectedMessage: string,
): void {
  const body = JSON.parse(rawText) as {
    success: boolean;
    error: { code: string; message: string };
  };
  assert.equal(body.success, false);
  assert.equal(body.error.code, "RATE_LIMIT_EXCEEDED");
  assert.equal(body.error.message, expectedMessage);
  assert.equal(rawText.includes(ALICE_ID), false);
  assert.equal(rawText.includes(BOB_ID), false);
  assert.equal(rawText.includes("token-alice"), false);
  assert.equal(rawText.includes("token-bob"), false);
}

describe("API per-user rate limiting", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("configures sensible process-local defaults for all limited endpoints", () => {
    assert.deepEqual(
      {
        windowMs: DEFAULT_UPLOAD_RATE_LIMIT.windowMs,
        limit: DEFAULT_UPLOAD_RATE_LIMIT.limit,
      },
      { windowMs: 15 * 60 * 1000, limit: 30 },
    );
    assert.deepEqual(
      {
        windowMs: DEFAULT_EXTRACT_RATE_LIMIT.windowMs,
        limit: DEFAULT_EXTRACT_RATE_LIMIT.limit,
      },
      { windowMs: 15 * 60 * 1000, limit: 20 },
    );
    assert.deepEqual(
      {
        windowMs: DEFAULT_EMBED_RATE_LIMIT.windowMs,
        limit: DEFAULT_EMBED_RATE_LIMIT.limit,
      },
      { windowMs: 15 * 60 * 1000, limit: 20 },
    );
    assert.deepEqual(
      {
        windowMs: DEFAULT_SEARCH_RATE_LIMIT.windowMs,
        limit: DEFAULT_SEARCH_RATE_LIMIT.limit,
      },
      { windowMs: 60 * 1000, limit: 30 },
    );
    assert.deepEqual(
      {
        windowMs: DEFAULT_CHAT_RATE_LIMIT.windowMs,
        limit: DEFAULT_CHAT_RATE_LIMIT.limit,
      },
      { windowMs: 60 * 1000, limit: 20 },
    );
  });

  it("enforces per-user rate limiting on POST /api/documents/:id/extract, isolates users, and rejects unauthenticated requests", async () => {
    const { documentsService, searchService } = createRateLimitStubServices();
    const server = await startRateLimitTestServer({
      documentsService,
      searchService,
      extractRateLimitOptions: { windowMs: 60_000, limit: 2 },
    });
    servers.push(server);

    const unauthRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/extract`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    assert.equal(unauthRes.status, 401);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(
        `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/extract`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer token-alice",
            "Content-Type": "application/json",
          },
          // Spoofed userId must not bypass or re-key Alice's JWT quota
          body: JSON.stringify({ userId: BOB_ID }),
        },
      );
      assert.equal(res.status, 200);
      assert.ok(res.headers.get("ratelimit"));
    }

    const throttledRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ userId: BOB_ID }),
      },
    );
    assert.equal(throttledRes.status, 429);
    assertRateLimitErrorResponse(
      await throttledRes.text(),
      DEFAULT_EXTRACT_RATE_LIMIT.message,
    );

    // Invalid token must still be rejected at authMiddleware with 401 even after Alice is throttled
    const invalidTokenRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer invalid-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(invalidTokenRes.status, 401);

    // Bob's extract quota is isolated from Alice's quota
    const bobRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_BOB_ID}/extract`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-bob",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(bobRes.status, 200);

    // Endpoint buckets are isolated: Alice can still call embed
    const aliceEmbedRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(aliceEmbedRes.status, 200);
  });

  it("enforces per-user rate limiting on POST /api/documents/:id/embed, isolates users, and rejects unauthenticated requests", async () => {
    const { documentsService, searchService } = createRateLimitStubServices();
    const server = await startRateLimitTestServer({
      documentsService,
      searchService,
      embedRateLimitOptions: { windowMs: 60_000, limit: 2 },
    });
    servers.push(server);

    const unauthRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/embed`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    assert.equal(unauthRes.status, 401);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(
        `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/embed`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer token-alice",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ userId: BOB_ID }),
        },
      );
      assert.equal(res.status, 200);
      assert.ok(res.headers.get("ratelimit"));
    }

    const throttledRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_ALICE_ID}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ userId: BOB_ID }),
      },
    );
    assert.equal(throttledRes.status, 429);
    assertRateLimitErrorResponse(
      await throttledRes.text(),
      DEFAULT_EMBED_RATE_LIMIT.message,
    );

    const bobRes = await fetch(
      `${server.baseUrl}/api/documents/${DOC_BOB_ID}/embed`,
      {
        method: "POST",
        headers: {
          Authorization: "Bearer token-bob",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(bobRes.status, 200);
  });

  it("enforces per-user rate limiting on POST /api/search, isolates users, and rejects unauthenticated requests", async () => {
    const { documentsService, searchService } = createRateLimitStubServices();
    const server = await startRateLimitTestServer({
      documentsService,
      searchService,
      searchRateLimitOptions: { windowMs: 60_000, limit: 2 },
    });
    servers.push(server);

    const unauthRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "architecture overview" }),
    });
    assert.equal(unauthRes.status, 401);

    for (let i = 0; i < 2; i += 1) {
      const res = await fetch(`${server.baseUrl}/api/search`, {
        method: "POST",
        headers: {
          Authorization: "Bearer token-alice",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          query: `search query ${i + 1}`,
          userId: BOB_ID,
        }),
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers.get("ratelimit"));
    }

    const throttledRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-alice",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query: "third search query exceeds limit",
        userId: BOB_ID,
      }),
    });
    assert.equal(throttledRes.status, 429);
    assertRateLimitErrorResponse(
      await throttledRes.text(),
      DEFAULT_SEARCH_RATE_LIMIT.message,
    );

    const unauthWhileThrottledRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer bad-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "unauth request while alice throttled" }),
    });
    assert.equal(unauthWhileThrottledRes.status, 401);

    const bobRes = await fetch(`${server.baseUrl}/api/search`, {
      method: "POST",
      headers: {
        Authorization: "Bearer token-bob",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: "bob search query" }),
    });
    assert.equal(bobRes.status, 200);
  });
});
