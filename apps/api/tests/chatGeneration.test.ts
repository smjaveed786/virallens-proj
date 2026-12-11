import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError, type GenerateContentResponse } from "@google/genai";
import { logger } from "../src/config/logger.js";
import { env } from "../src/config/env.js";
import {
  createChatGenerationService,
  DEFAULT_CHAT_MODEL,
  defaultChatGenerationService,
  type ChatGenerationProviderClient,
} from "../src/services/chatGeneration.service.js";
import { AppError } from "../src/utils/appError.js";

function makeGenerateResponse(params: {
  text?: string;
  parts?: Array<{ text?: string; thought?: boolean }>;
  finishReason?: string;
  blockReason?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}): GenerateContentResponse {
  const parts =
    params.parts ??
    (params.text !== undefined ? [{ text: params.text }] : []);

  const obj: Record<string, unknown> = {
    candidates:
      parts.length > 0 || params.finishReason
        ? [
            {
              content: { role: "model", parts },
              ...(params.finishReason
                ? { finishReason: params.finishReason }
                : {}),
            },
          ]
        : [],
    ...(params.blockReason
      ? { promptFeedback: { blockReason: params.blockReason } }
      : {}),
    ...(params.usageMetadata ? { usageMetadata: params.usageMetadata } : {}),
  };

  if (params.text !== undefined) {
    obj.text = params.text;
  }

  return obj as unknown as GenerateContentResponse;
}

describe("ChatGenerationService unit tests", () => {
  it("generates answer with systemInstruction, contents, temperature, maxOutputTokens, and usage metadata", async () => {
    const recordedParams: Parameters<
      ChatGenerationProviderClient["generateContent"]
    >[0][] = [];

    const service = createChatGenerationService({
      model: "gemini-3.5-flash-lite",
      defaultTemperature: 0.1,
      defaultMaxOutputTokens: 1024,
      client: {
        async generateContent(params) {
          recordedParams.push(params);
          return makeGenerateResponse({
            text: "  Revenue grew 42% in Q4 [Source 1].  ",
            finishReason: "STOP",
            usageMetadata: {
              promptTokenCount: 250,
              candidatesTokenCount: 18,
              totalTokenCount: 268,
            },
          });
        },
      },
    });

    const result = await service.generateAnswer({
      systemInstruction: "Answer strictly from context.",
      contents: [
        { role: "user", text: "What happened in Q3?" },
        { role: "model", text: "Q3 was flat." },
        { role: "user", text: "What about Q4?" },
      ],
    });

    assert.equal(recordedParams.length, 1);
    assert.equal(recordedParams[0]?.model, "gemini-3.5-flash-lite");
    assert.equal(
      recordedParams[0]?.config.systemInstruction,
      "Answer strictly from context.",
    );
    assert.equal(recordedParams[0]?.config.temperature, 0.1);
    assert.equal(recordedParams[0]?.config.maxOutputTokens, 1024);
    assert.deepEqual(recordedParams[0]?.contents, [
      { role: "user", parts: [{ text: "What happened in Q3?" }] },
      { role: "model", parts: [{ text: "Q3 was flat." }] },
      { role: "user", parts: [{ text: "What about Q4?" }] },
    ]);

    assert.equal(result.text, "Revenue grew 42% in Q4 [Source 1].");
    assert.equal(result.model, "gemini-3.5-flash-lite");
    assert.equal(result.finishReason, "STOP");
    assert.deepEqual(result.usage, {
      promptTokenCount: 250,
      candidatesTokenCount: 18,
      totalTokenCount: 268,
    });
  });

  it("uses gemini-3.5-flash-lite as the default chat model when no override is configured", async () => {
    assert.equal(DEFAULT_CHAT_MODEL, "gemini-3.5-flash-lite");
    if (!process.env.GEMINI_CHAT_MODEL) {
      assert.equal(env.GEMINI_CHAT_MODEL, "gemini-3.5-flash-lite");
      assert.equal(defaultChatGenerationService.model, "gemini-3.5-flash-lite");
    }

    const recordedModels: string[] = [];
    const service = createChatGenerationService({
      client: {
        async generateContent(params) {
          recordedModels.push(params.model);
          return makeGenerateResponse({
            text: "Default model response [Source 1].",
            finishReason: "STOP",
          });
        },
      },
    });

    const result = await service.generateAnswer({
      systemInstruction: "Be concise.",
      contents: [{ role: "user", text: "Hello?" }],
    });

    assert.equal(service.model, env.GEMINI_CHAT_MODEL);
    assert.deepEqual(recordedModels, [env.GEMINI_CHAT_MODEL]);
    assert.equal(result.model, env.GEMINI_CHAT_MODEL);
  });

  it("extracts non-thought candidate text when top-level response.text is absent", async () => {
    const service = createChatGenerationService({
      client: {
        async generateContent() {
          return makeGenerateResponse({
            parts: [
              { text: "internal reasoning", thought: true },
              { text: "Final grounded answer." },
            ],
            finishReason: "STOP",
          });
        },
      },
    });

    const result = await service.generateAnswer({
      systemInstruction: "System rules",
      contents: [{ role: "user", text: "Question" }],
    });

    assert.equal(result.text, "Final grounded answer.");
    assert.equal(result.usage, null);
  });

  it("rejects empty, whitespace-only, missing, and safety-blocked responses with 502 CHAT_EMPTY_RESPONSE", async () => {
    const cases: GenerateContentResponse[] = [
      makeGenerateResponse({ text: "" }),
      makeGenerateResponse({ text: "   \n\t  " }),
      makeGenerateResponse({ parts: [], blockReason: "SAFETY" }),
      {} as GenerateContentResponse,
    ];

    for (const mockResponse of cases) {
      const service = createChatGenerationService({
        maxRetries: 0,
        client: {
          async generateContent() {
            return mockResponse;
          },
        },
      });

      await assert.rejects(
        () =>
          service.generateAnswer({
            systemInstruction: "System rules",
            contents: [{ role: "user", text: "Question" }],
          }),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 502 &&
          err.code === "CHAT_EMPTY_RESPONSE",
      );
    }
  });

  it("aborts stalled generation calls on timeout and throws 504 CHAT_TIMEOUT", async () => {
    let signalAborted = false;
    const service = createChatGenerationService({
      timeoutMs: 15,
      maxRetries: 0,
      client: {
        async generateContent(params) {
          return await new Promise<GenerateContentResponse>((_resolve, reject) => {
            params.config.abortSignal?.addEventListener("abort", () => {
              signalAborted = true;
              reject(params.config.abortSignal?.reason);
            });
          });
        },
      },
    });

    await assert.rejects(
      () =>
        service.generateAnswer({
          systemInstruction: "System rules",
          contents: [{ role: "user", text: "Question" }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 504 &&
        err.code === "CHAT_TIMEOUT",
    );

    assert.equal(signalAborted, true);
  });

  it("retries transient provider errors with exponential backoff and jitter, and maps exhausted retries safely", async () => {
    let attempts = 0;
    const sleepDelays: number[] = [];

    const recoveringService = createChatGenerationService({
      maxRetries: 2,
      baseRetryDelayMs: 100,
      randomFn: () => 0.5, // jitter = floor(0.5 * 100 * 0.5) = 25ms
      sleepFn: async (ms) => {
        sleepDelays.push(ms);
      },
      client: {
        async generateContent() {
          attempts += 1;
          if (attempts === 1) {
            throw new ApiError({ message: "Temporary 503", status: 503 });
          }
          if (attempts === 2) {
            throw new ApiError({ message: "Rate limit 429", status: 429 });
          }
          return makeGenerateResponse({ text: "Recovered answer." });
        },
      },
    });

    const recovered = await recoveringService.generateAnswer({
      systemInstruction: "System rules",
      contents: [{ role: "user", text: "Question" }],
    });
    assert.equal(attempts, 3);
    assert.deepEqual(sleepDelays, [125, 225]);
    assert.equal(recovered.text, "Recovered answer.");

    const exhaustedRateLimitService = createChatGenerationService({
      maxRetries: 2,
      baseRetryDelayMs: 1,
      sleepFn: async () => {},
      client: {
        async generateContent() {
          throw new ApiError({ message: "Still rate limited", status: 429 });
        },
      },
    });

    await assert.rejects(
      () =>
        exhaustedRateLimitService.generateAnswer({
          systemInstruction: "System rules",
          contents: [{ role: "user", text: "Question" }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 429 &&
        err.code === "CHAT_RATE_LIMITED",
    );

    const exhaustedServerService = createChatGenerationService({
      maxRetries: 1,
      baseRetryDelayMs: 1,
      sleepFn: async () => {},
      client: {
        async generateContent() {
          throw new ApiError({ message: "Internal backend failure", status: 500 });
        },
      },
    });

    await assert.rejects(
      () =>
        exhaustedServerService.generateAnswer({
          systemInstruction: "System rules",
          contents: [{ role: "user", text: "Question" }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 502 &&
        err.code === "CHAT_PROVIDER_ERROR",
    );
  });

  it("fails fast on invalid API credentials (401/403) without retrying", async () => {
    for (const status of [401, 403]) {
      let calls = 0;
      const service = createChatGenerationService({
        maxRetries: 2,
        baseRetryDelayMs: 1,
        sleepFn: async () => {},
        client: {
          async generateContent() {
            calls += 1;
            throw new ApiError({
              message: "Invalid API key AIzaSecretLeakCheck",
              status,
            });
          },
        },
      });

      await assert.rejects(
        () =>
          service.generateAnswer({
            systemInstruction: "System rules",
            contents: [{ role: "user", text: "Question" }],
          }),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 502 &&
          err.code === "CHAT_PROVIDER_AUTH_FAILED" &&
          !err.message.includes("AIzaSecretLeakCheck"),
      );
      assert.equal(calls, 1);
    }
  });

  it("throws 503 GEMINI_NOT_CONFIGURED when GEMINI_API_KEY is missing or empty", async () => {
    for (const keyVal of [undefined, "", "   "]) {
      const service = createChatGenerationService({
        apiKeyProvider: () => keyVal,
      });

      await assert.rejects(
        () =>
          service.generateAnswer({
            systemInstruction: "System rules",
            contents: [{ role: "user", text: "Question" }],
          }),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 503 &&
          err.code === "GEMINI_NOT_CONFIGURED",
      );
    }
  });

  it("never exposes API keys, prompts, generated text, or raw provider errors in logs or thrown errors", async () => {
    const promptSecret = "TOP_SECRET_DOCUMENT_AND_PROMPT_TEXT";
    const systemSecret = "SYSTEM_INSTRUCTION_MARKER";
    const apiKeySecret = "AIzaSyFakeSecretSentinelKey123456";
    const rawProviderSecret = "RAW_PROVIDER_INTERNAL_DETAIL";

    const loggedPayloads: string[] = [];
    const origInfo = logger.info.bind(logger);
    const origWarn = logger.warn.bind(logger);
    const origError = logger.error.bind(logger);

    const capture =
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) => {
        loggedPayloads.push(JSON.stringify(args));
        return fn(...args);
      };

    logger.info = capture(origInfo as (...args: unknown[]) => unknown) as typeof logger.info;
    logger.warn = capture(origWarn as (...args: unknown[]) => unknown) as typeof logger.warn;
    logger.error = capture(origError as (...args: unknown[]) => unknown) as typeof logger.error;

    try {
      const okService = createChatGenerationService({
        client: {
          async generateContent() {
            return makeGenerateResponse({
              text: "CONFIDENTIAL_GENERATED_ANSWER_TEXT",
              usageMetadata: { totalTokenCount: 42 },
            });
          },
        },
      });

      await okService.generateAnswer({
        systemInstruction: systemSecret,
        contents: [{ role: "user", text: promptSecret }],
      });

      const errService = createChatGenerationService({
        maxRetries: 0,
        client: {
          async generateContent() {
            throw new ApiError({
              message: `${apiKeySecret} ${rawProviderSecret}`,
              status: 400,
            });
          },
        },
      });

      await assert.rejects(
        () =>
          errService.generateAnswer({
            systemInstruction: systemSecret,
            contents: [{ role: "user", text: promptSecret }],
          }),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.message.includes(apiKeySecret), false);
          assert.equal(err.message.includes(rawProviderSecret), false);
          assert.equal(err.message.includes(promptSecret), false);
          return true;
        },
      );

      const allLogs = loggedPayloads.join("\n");
      assert.equal(allLogs.includes(promptSecret), false);
      assert.equal(allLogs.includes(systemSecret), false);
      assert.equal(allLogs.includes(apiKeySecret), false);
      assert.equal(allLogs.includes(rawProviderSecret), false);
      assert.equal(
        allLogs.includes("CONFIDENTIAL_GENERATED_ANSWER_TEXT"),
        false,
      );
    } finally {
      logger.info = origInfo;
      logger.warn = origWarn;
      logger.error = origError;
    }
  });

  it("validates invalid prompts, empty contents, and out-of-range generation parameters", async () => {
    const service = createChatGenerationService({
      client: {
        async generateContent() {
          throw new Error("Should not reach provider");
        },
      },
    });

    await assert.rejects(
      () =>
        service.generateAnswer({
          systemInstruction: "   ",
          contents: [{ role: "user", text: "Hi" }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "INVALID_CHAT_PROMPT",
    );

    await assert.rejects(
      () =>
        service.generateAnswer({
          systemInstruction: "Rules",
          contents: [],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "INVALID_CHAT_CONTENTS",
    );

    await assert.rejects(
      () =>
        service.generateAnswer({
          systemInstruction: "Rules",
          contents: [{ role: "user", text: "Hi" }],
          temperature: 3,
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "INVALID_CHAT_CONFIG",
    );
  });
});
