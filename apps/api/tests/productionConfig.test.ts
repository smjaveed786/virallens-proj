import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { afterEach, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import {
  env,
  parseCorsOrigins,
  validateEnvConfig,
} from "../src/config/env.js";

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startServer(
  trustProxy?: boolean | number,
): Promise<{ server: TestServer; app: ReturnType<typeof createApp> }> {
  const app = createApp({
    enableRequestLogging: false,
    enableRateLimiting: false,
    ...(trustProxy !== undefined ? { trustProxy } : {}),
  });

  const listener = await new Promise<ReturnType<typeof app.listen>>(
    (resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    },
  );

  const address = listener.address() as AddressInfo;
  return {
    app,
    server: {
      baseUrl: `http://127.0.0.1:${address.port}`,
      close: () =>
        new Promise<void>((resolve, reject) => {
          listener.close((err) => (err ? reject(err) : resolve()));
        }),
    },
  };
}

describe("Production configuration, CORS, trust proxy, and readiness", () => {
  const servers: TestServer[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) {
        await server.close();
      }
    }
  });

  it("preserves optional secrets in development and normalizes CORS origins", () => {
    const devConfig = validateEnvConfig({
      NODE_ENV: "development",
      PORT: "5000",
    });

    assert.equal(devConfig.env.NODE_ENV, "development");
    assert.equal(devConfig.env.TRUST_PROXY, false);
    assert.deepEqual(devConfig.corsOrigins, ["http://localhost:3000"]);
    assert.deepEqual(
      parseCorsOrigins("https://app.virallens.com/, https://admin.virallens.com/ "),
      ["https://app.virallens.com", "https://admin.virallens.com"],
    );
  });

  it("fails fast in production when required secrets or CORS_ORIGIN are missing without leaking values", () => {
    const secretSentinel = "super-secret-sentinel-value-do-not-print";

    assert.throws(
      () =>
        validateEnvConfig({
          NODE_ENV: "production",
          GEMINI_API_KEY: secretSentinel,
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.ok(err.message.includes("SUPABASE_URL"));
        assert.ok(err.message.includes("SUPABASE_PUBLISHABLE_KEY"));
        assert.ok(err.message.includes("SUPABASE_SECRET_KEY"));
        assert.ok(err.message.includes("CORS_ORIGIN"));
        assert.equal(err.message.includes("GEMINI_API_KEY"), false);
        assert.equal(err.message.includes(secretSentinel), false);
        return true;
      },
    );

    assert.throws(
      () =>
        validateEnvConfig({
          NODE_ENV: "production",
          SUPABASE_URL: "https://example.supabase.co",
          SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
          SUPABASE_SECRET_KEY: secretSentinel,
          GEMINI_API_KEY: secretSentinel,
          CORS_ORIGIN: "*",
        }),
      /CORS_ORIGIN cannot use wildcard/,
    );
  });

  it("accepts complete production config and configures numeric trust proxy hops", () => {
    const prod = validateEnvConfig({
      NODE_ENV: "production",
      PORT: "8080",
      CORS_ORIGIN: "https://app.virallens.example/",
      TRUST_PROXY: "1",
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example",
      SUPABASE_SECRET_KEY: "sb_secret_example",
      GEMINI_API_KEY: "AIzaExampleKeyForValidationTest",
    });

    assert.equal(prod.env.NODE_ENV, "production");
    assert.equal(prod.env.TRUST_PROXY, 1);
    assert.deepEqual(prod.corsOrigins, ["https://app.virallens.example"]);

    const { app } = { app: createApp({ enableRequestLogging: false, trustProxy: prod.env.TRUST_PROXY }) };
    assert.equal(app.get("trust proxy"), 1);
  });

  it("serves GET /api/health liveness and non-secret GET /api/health/ready diagnostics", async () => {
    const { server } = await startServer(false);
    servers.push(server);

    const healthRes = await fetch(`${server.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      success: boolean;
      data: { status: string; service: string; environment: string };
    };
    assert.equal(healthJson.success, true);
    assert.equal(healthJson.data.status, "ok");
    assert.equal(healthJson.data.service, "virallens-api");

    const readyRes = await fetch(`${server.baseUrl}/api/health/ready`);
    const readyText = await readyRes.text();
    assert.ok(readyRes.status === 200 || readyRes.status === 503);
    const readyJson = JSON.parse(readyText) as {
      success: boolean;
      data?: { checks: Record<string, boolean>; status: string };
      error?: { code: string; details?: { checks: Record<string, boolean> } };
    };

    const checks = readyJson.success
      ? readyJson.data?.checks
      : readyJson.error?.details?.checks;
    assert.equal(typeof checks?.supabaseConfigured, "boolean");
    assert.equal(typeof checks?.geminiConfigured, "boolean");
    assert.equal(typeof checks?.corsConfigured, "boolean");

    if (env.supabaseSecretKey) {
      assert.equal(readyText.includes(env.supabaseSecretKey), false);
    }
    if (env.GEMINI_API_KEY) {
      assert.equal(readyText.includes(env.GEMINI_API_KEY), false);
    }
  });
});
