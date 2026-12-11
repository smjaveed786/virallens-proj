import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ApiError,
  createApiClient,
  parseApiResponse,
} from "@/lib/api/client";
import { getApiBaseUrl } from "@/lib/supabase/env";
import { cn } from "@/lib/utils";

describe("Frontend foundation utilities and API client", () => {
  it("merges and deduplicates Tailwind utility classes via cn()", () => {
    assert.equal(cn("px-2 py-1", "px-4"), "py-1 px-4");
    assert.equal(
      cn("bg-zinc-900 text-zinc-100", false && "hidden", "bg-indigo-500"),
      "text-zinc-100 bg-indigo-500",
    );
  });

  it("unwraps valid backend success envelopes", async () => {
    const response = new Response(
      JSON.stringify({
        success: true,
        data: { status: "ok", service: "virallens-api" },
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );

    const data = await parseApiResponse<{ status: string; service: string }>(
      response,
    );
    assert.deepEqual(data, { status: "ok", service: "virallens-api" });
  });

  it("maps structured backend error envelopes and status fallbacks to ApiError", async () => {
    const structured = new Response(
      JSON.stringify({
        success: false,
        error: {
          code: "CHAT_RATE_LIMITED",
          message: "Rate limit exceeded",
          details: { retryAfter: 30 },
        },
      }),
      {
        status: 429,
        headers: { "Content-Type": "application/json" },
      },
    );

    await assert.rejects(
      () => parseApiResponse(structured),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 429);
        assert.equal(error.code, "CHAT_RATE_LIMITED");
        assert.equal(error.message, "Rate limit exceeded");
        assert.deepEqual(error.details, { retryAfter: 30 });
        assert.equal(error.isRateLimited, true);
        assert.equal(error.isUnauthorized, false);
        return true;
      },
    );

    const fallbackStatuses = [
      { status: 401, expectedCode: "UNAUTHORIZED", isUnauth: true, isLimit: false },
      { status: 429, expectedCode: "RATE_LIMIT_EXCEEDED", isUnauth: false, isLimit: true },
      { status: 502, expectedCode: "BAD_GATEWAY", isUnauth: false, isLimit: false },
      { status: 504, expectedCode: "GATEWAY_TIMEOUT", isUnauth: false, isLimit: false },
    ];

    for (const item of fallbackStatuses) {
      const res = new Response("<html>Gateway Error</html>", {
        status: item.status,
      });
      await assert.rejects(
        () => parseApiResponse(res),
        (error: unknown) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.status, item.status);
          assert.equal(error.code, item.expectedCode);
          assert.equal(error.isUnauthorized, item.isUnauth);
          assert.equal(error.isRateLimited, item.isLimit);
          return true;
        },
      );
    }

    const unexpectedEnvelope = new Response(JSON.stringify({ ok: true }), {
      status: 200,
    });
    await assert.rejects(
      () => parseApiResponse(unexpectedEnvelope),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 502);
        assert.equal(error.code, "INVALID_API_RESPONSE");
        return true;
      },
    );
  });

  it("attaches Bearer token, handles FormData uploads without manual Content-Type, and fails safely on missing auth or network errors", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const secretToken = "jwt-sentinel-do-not-leak";

    const client = createApiClient({
      baseUrl: "http://localhost:5000",
      getAccessToken: async () => secretToken,
      fetchFn: async (input, init = {}) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({
            success: true,
            data: { documents: [], pagination: { page: 2, limit: 10, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: true } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    await client.listDocuments({ page: 2, limit: 10 });
    assert.equal(calls.length, 1);
    assert.equal(
      calls[0]?.url,
      "http://localhost:5000/api/documents?page=2&limit=10",
    );
    const listHeaders = new Headers(calls[0]?.init.headers);
    assert.equal(listHeaders.get("Authorization"), `Bearer ${secretToken}`);

    // Unauthenticated health endpoint skips Authorization header
    await client.getHealth();
    const healthHeaders = new Headers(calls[1]?.init.headers);
    assert.equal(healthHeaders.get("Authorization"), null);

    // FormData upload omits manual Content-Type so browser supplies boundary
    const pdfFile = new File(["%PDF-1.4\n"], "sample.pdf", {
      type: "application/pdf",
    });
    await client.uploadDocument(pdfFile, "Sample PDF");
    const uploadHeaders = new Headers(calls[2]?.init.headers);
    assert.equal(uploadHeaders.get("Authorization"), `Bearer ${secretToken}`);
    assert.equal(uploadHeaders.get("Content-Type"), null);
    assert.ok(calls[2]?.init.body instanceof FormData);

    // Missing token rejects with 401 without hitting network
    let fetchInvoked = false;
    const unauthClient = createApiClient({
      baseUrl: "http://localhost:5000",
      getAccessToken: async () => null,
      fetchFn: async () => {
        fetchInvoked = true;
        return new Response();
      },
    });
    await assert.rejects(
      () => unauthClient.getMe(),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 401);
        assert.equal(error.code, "UNAUTHORIZED");
        return true;
      },
    );
    assert.equal(fetchInvoked, false);

    // Network failure produces ApiError without exposing token
    const failingClient = createApiClient({
      baseUrl: "http://localhost:5000",
      getAccessToken: async () => secretToken,
      fetchFn: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await assert.rejects(
      () => failingClient.getProfile(),
      (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 0);
        assert.equal(error.code, "NETWORK_ERROR");
        assert.equal(error.message.includes(secretToken), false);
        return true;
      },
    );
  });

  it("requires NEXT_PUBLIC_API_URL in production requests without breaking module instantiation or development fallback", () => {
    const envRecord = process.env as Record<string, string | undefined>;
    const prevNodeEnv = envRecord.NODE_ENV;
    const prevApiUrl = envRecord.NEXT_PUBLIC_API_URL;

    try {
      envRecord.NODE_ENV = "development";
      delete envRecord.NEXT_PUBLIC_API_URL;
      assert.equal(getApiBaseUrl(), "http://localhost:5000");

      envRecord.NEXT_PUBLIC_API_URL = "https://api.virallens.example///";
      assert.equal(getApiBaseUrl(), "https://api.virallens.example");

      envRecord.NODE_ENV = "production";
      delete envRecord.NEXT_PUBLIC_API_URL;
      // Lazy resolution lets Next.js instantiate client helpers at build time
      assert.doesNotThrow(() => createApiClient());
      assert.throws(
        () => getApiBaseUrl(),
        /Missing NEXT_PUBLIC_API_URL environment variable for production API requests/,
      );
    } finally {
      envRecord.NODE_ENV = prevNodeEnv;
      if (prevApiUrl === undefined) {
        delete envRecord.NEXT_PUBLIC_API_URL;
      } else {
        envRecord.NEXT_PUBLIC_API_URL = prevApiUrl;
      }
    }
  });

  it("sends authenticated POST /api/search requests with optional documentId scope and unwraps vector results", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const client = createApiClient({
      baseUrl: "http://localhost:5000",
      getAccessToken: async () => "search-token",
      fetchFn: async (input, init = {}) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              query: "Project Nebula latency",
              topK: 5,
              model: "gemini-embedding-001",
              dimensions: 1536,
              documentId: "164c3705-9c21-4521-ba08-d98128f5ed81",
              versionId: null,
              totalResults: 1,
              results: [
                {
                  chunkId: "chunk-2",
                  documentId: "164c3705-9c21-4521-ba08-d98128f5ed81",
                  documentVersionId: "ver-1",
                  documentTitle: "virallens-audit-test",
                  fileName: "virallens-audit-test.pdf",
                  chunkIndex: 1,
                  pageNumber: 2,
                  content: "Project Nebula will launch on March 15, 2027.",
                  embeddingModel: "gemini-embedding-001",
                  similarity: 0.78,
                  citation: {
                    documentId: "164c3705-9c21-4521-ba08-d98128f5ed81",
                    documentVersionId: "ver-1",
                    documentTitle: "virallens-audit-test",
                    fileName: "virallens-audit-test.pdf",
                    pageNumber: 2,
                    chunkIndex: 1,
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const result = await client.searchDocuments({
      query: "Project Nebula latency",
      topK: 5,
      documentId: "164c3705-9c21-4521-ba08-d98128f5ed81",
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "http://localhost:5000/api/search");
    assert.equal(calls[0]?.init.method, "POST");
    assert.equal(
      new Headers(calls[0]?.init.headers).get("Authorization"),
      "Bearer search-token",
    );
    assert.equal(
      calls[0]?.init.body,
      JSON.stringify({
        query: "Project Nebula latency",
        topK: 5,
        documentId: "164c3705-9c21-4521-ba08-d98128f5ed81",
      }),
    );
    assert.equal(result.totalResults, 1);
    assert.equal(result.results[0]?.pageNumber, 2);
    assert.equal(result.results[0]?.similarity, 0.78);
  });
});
