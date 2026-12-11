import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp, type CreateAppOptions } from "../src/app.js";
import type { ProfileService, UserProfile } from "../src/services/profile.service.js";
import type { TokenVerifier } from "../src/types/auth.js";
import { AppError } from "../src/utils/appError.js";

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(
  options: Omit<CreateAppOptions, "enableRequestLogging"> = {},
): Promise<TestServer> {
  const app = createApp({
    enableRequestLogging: false,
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

function createInMemoryProfileService(
  seed: Record<string, UserProfile> = {},
): ProfileService {
  const store = new Map<string, UserProfile>(Object.entries(seed));

  return {
    async getUserProfile(auth) {
      return (
        store.get(auth.userId) ?? {
          id: auth.userId,
          email: auth.email || null,
          fullName: auth.fullName,
          avatarUrl: null,
          createdAt: null,
          updatedAt: null,
        }
      );
    },
    async updateUserProfile(auth, input) {
      const existing = store.get(auth.userId);
      const now = new Date().toISOString();
      const updated: UserProfile = {
        id: auth.userId,
        email: auth.email || null,
        fullName: input.fullName,
        avatarUrl: existing?.avatarUrl ?? null,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      store.set(auth.userId, updated);
      return updated;
    },
  };
}

describe("ViralLens API authentication & authorization", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("allows unauthenticated requests to GET /api/health", async () => {
    const server = await startTestServer();
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/health`);
    const body = (await response.json()) as {
      success: boolean;
      data: { status: string; service: string };
    };

    assert.equal(response.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.status, "ok");
    assert.equal(body.data.service, "virallens-api");
  });

  it("rejects GET /api/auth/me without Authorization header with 401", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => ({
        userId: "user-123",
        email: "user@example.com",
        fullName: "Test User",
        role: "authenticated",
      }),
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/auth/me`);
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("rejects GET /api/auth/me with non-Bearer Authorization scheme with 401", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => ({
        userId: "user-123",
        email: "user@example.com",
        fullName: null,
        role: "authenticated",
      }),
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/auth/me`, {
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("rejects GET /api/auth/me with an invalid or expired JWT with 401", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => {
        throw new AppError(
          401,
          "INVALID_TOKEN",
          "Invalid or expired authentication token",
        );
      },
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/auth/me`, {
      headers: { Authorization: "Bearer expired.jwt.token" },
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "INVALID_TOKEN");
  });

  it("fails closed when verifier throws an unexpected error", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => {
        throw new Error("unexpected network glitch");
      },
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/auth/me`, {
      headers: { Authorization: "Bearer some.token" },
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "UNAUTHORIZED");
  });

  it("derives user identity strictly from verified JWT and ignores client user_id", async () => {
    let seenToken = "";
    const server = await startTestServer({
      tokenVerifier: async (token) => {
        seenToken = token;
        return {
          userId: "jwt-verified-user-id",
          email: "verified@virallens.ai",
          fullName: "Verified User",
          role: "authenticated",
        };
      },
    });
    servers.push(server);

    const response = await fetch(
      `${server.baseUrl}/api/auth/me?user_id=spoofed-attacker-id`,
      {
        headers: {
          Authorization: "Bearer valid.supabase.jwt",
          "x-user-id": "spoofed-header-id",
        },
      },
    );
    const body = (await response.json()) as {
      success: boolean;
      data: {
        userId: string;
        email: string;
        fullName: string | null;
        role: string | null;
      };
    };

    assert.equal(response.status, 200);
    assert.equal(seenToken, "valid.supabase.jwt");
    assert.equal(body.success, true);
    assert.equal(body.data.userId, "jwt-verified-user-id");
    assert.equal(body.data.email, "verified@virallens.ai");
    assert.equal(body.data.fullName, "Verified User");
  });

  it("protects /api/profile endpoints against unauthenticated requests", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => ({
        userId: "user-123",
        email: "user@example.com",
        fullName: null,
        role: "authenticated",
      }),
    });
    servers.push(server);

    const getRes = await fetch(`${server.baseUrl}/api/profile`);
    assert.equal(getRes.status, 401);

    const patchRes = await fetch(`${server.baseUrl}/api/profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "Attacker" }),
    });
    assert.equal(patchRes.status, 401);
  });

  it("validates PATCH /api/profile body for authenticated requests", async () => {
    const server = await startTestServer({
      tokenVerifier: async () => ({
        userId: "user-123",
        email: "user@example.com",
        fullName: null,
        role: "authenticated",
      }),
    });
    servers.push(server);

    const response = await fetch(`${server.baseUrl}/api/profile`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer valid.jwt",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fullName: "   " }),
    });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string };
    };

    assert.equal(response.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, "VALIDATION_ERROR");
  });

  it("prevents cross-user profile access and updates strictly for verified JWT user", async () => {
    const multiUserVerifier: TokenVerifier = async (token) => {
      if (token === "token-user-a") {
        return {
          userId: "user-a",
          email: "a@virallens.ai",
          fullName: "Alice",
          role: "authenticated",
        };
      }
      if (token === "token-user-b") {
        return {
          userId: "user-b",
          email: "b@virallens.ai",
          fullName: "Bob",
          role: "authenticated",
        };
      }
      throw new AppError(401, "INVALID_TOKEN", "Invalid token");
    };

    const profileService = createInMemoryProfileService({
      "user-a": {
        id: "user-a",
        email: "a@virallens.ai",
        fullName: "Alice",
        avatarUrl: null,
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
      "user-b": {
        id: "user-b",
        email: "b@virallens.ai",
        fullName: "Bob",
        avatarUrl: null,
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:00.000Z",
      },
    });

    const server = await startTestServer({
      tokenVerifier: multiUserVerifier,
      profileService,
    });
    servers.push(server);

    // User A attempts to query or overwrite User B via spoofed user_id / id
    const getRes = await fetch(`${server.baseUrl}/api/profile?user_id=user-b`, {
      headers: { Authorization: "Bearer token-user-a" },
    });
    const getBody = (await getRes.json()) as {
      success: boolean;
      data: { profile: UserProfile };
    };
    assert.equal(getRes.status, 200);
    assert.equal(getBody.data.profile.id, "user-a");
    assert.equal(getBody.data.profile.fullName, "Alice");

    const patchRes = await fetch(`${server.baseUrl}/api/profile`, {
      method: "PATCH",
      headers: {
        Authorization: "Bearer token-user-a",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        id: "user-b",
        user_id: "user-b",
        fullName: "Alice Updated",
      }),
    });
    const patchBody = (await patchRes.json()) as {
      success: boolean;
      data: { profile: UserProfile };
    };
    assert.equal(patchRes.status, 200);
    assert.equal(patchBody.data.profile.id, "user-a");
    assert.equal(patchBody.data.profile.fullName, "Alice Updated");

    // Verify User B's profile remained untouched
    const bobRes = await fetch(`${server.baseUrl}/api/profile`, {
      headers: { Authorization: "Bearer token-user-b" },
    });
    const bobBody = (await bobRes.json()) as {
      success: boolean;
      data: { profile: UserProfile };
    };
    assert.equal(bobRes.status, 200);
    assert.equal(bobBody.data.profile.id, "user-b");
    assert.equal(bobBody.data.profile.fullName, "Bob");
  });
});
