import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import type {
  ChatContentTurn,
  ChatTokenUsage,
  GenerateChatInput,
  GenerateChatResult,
} from "../types/chat.js";
import { AppError } from "../utils/appError.js";
import {
  executeWithProviderRetries,
  mapGeminiProviderError,
  runWithAbortTimeout,
} from "../utils/geminiHelpers.js";

export const DEFAULT_CHAT_MODEL = "gemini-3.5-flash-lite" as const;

export interface ChatGenerationProviderClient {
  generateContent(params: {
    model: string;
    contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>;
    config: {
      systemInstruction: string;
      temperature: number;
      maxOutputTokens: number;
      abortSignal?: AbortSignal;
    };
  }): Promise<GenerateContentResponse>;
}

export interface ChatGenerationService {
  readonly model: string;
  readonly defaultTemperature: number;
  readonly defaultMaxOutputTokens: number;
  generateAnswer(input: GenerateChatInput): Promise<GenerateChatResult>;
}

function createDefaultChatClient(
  getApiKey: () => string | undefined,
): ChatGenerationProviderClient {
  let cachedClient: GoogleGenAI | null = null;
  let cachedKey: string | undefined;

  return {
    async generateContent(params) {
      const apiKey = getApiKey();
      if (!apiKey || apiKey.trim().length === 0) {
        throw new AppError(
          503,
          "GEMINI_NOT_CONFIGURED",
          "GEMINI_API_KEY is not configured on the server",
        );
      }

      if (!cachedClient || cachedKey !== apiKey) {
        cachedClient = new GoogleGenAI({ apiKey });
        cachedKey = apiKey;
      }

      return cachedClient.models.generateContent({
        model: params.model,
        contents: params.contents,
        config: {
          systemInstruction: params.config.systemInstruction,
          temperature: params.config.temperature,
          maxOutputTokens: params.config.maxOutputTokens,
          ...(params.config.abortSignal
            ? { abortSignal: params.config.abortSignal }
            : {}),
        },
      });
    },
  };
}

function validateChatInput(
  input: GenerateChatInput,
  temperature: number,
  maxOutputTokens: number,
): void {
  if (
    typeof input.systemInstruction !== "string" ||
    input.systemInstruction.trim().length === 0
  ) {
    throw new AppError(
      400,
      "INVALID_CHAT_PROMPT",
      "systemInstruction must be a non-empty string",
    );
  }

  if (!Array.isArray(input.contents) || input.contents.length === 0) {
    throw new AppError(
      400,
      "INVALID_CHAT_CONTENTS",
      "contents must contain at least one conversation turn",
    );
  }

  for (let i = 0; i < input.contents.length; i += 1) {
    const turn = input.contents[i];
    if (
      !turn ||
      (turn.role !== "user" && turn.role !== "model") ||
      typeof turn.text !== "string" ||
      turn.text.trim().length === 0
    ) {
      throw new AppError(
        400,
        "INVALID_CHAT_CONTENTS",
        `Conversation turn at index ${i} must have role 'user' or 'model' and non-empty text`,
      );
    }
  }

  if (typeof temperature !== "number" || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new AppError(
      400,
      "INVALID_CHAT_CONFIG",
      "temperature must be a finite number between 0 and 2",
    );
  }

  if (
    !Number.isInteger(maxOutputTokens) ||
    maxOutputTokens < 1 ||
    maxOutputTokens > 8192
  ) {
    throw new AppError(
      400,
      "INVALID_CHAT_CONFIG",
      "maxOutputTokens must be an integer between 1 and 8192",
    );
  }
}

function toSdkContents(
  turns: ChatContentTurn[],
): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  return turns.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));
}

function extractCandidateText(response: GenerateContentResponse): string {
  const parts = response.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return "";
  }

  let combined = "";
  for (const part of parts) {
    if (part && !part.thought && typeof part.text === "string") {
      combined += part.text;
    }
  }
  return combined;
}

function extractUsageMetadata(
  response: GenerateContentResponse,
): ChatTokenUsage | null {
  const usage = response.usageMetadata;
  if (!usage) {
    return null;
  }
  return {
    promptTokenCount:
      typeof usage.promptTokenCount === "number" ? usage.promptTokenCount : null,
    candidatesTokenCount:
      typeof usage.candidatesTokenCount === "number"
        ? usage.candidatesTokenCount
        : null,
    totalTokenCount:
      typeof usage.totalTokenCount === "number" ? usage.totalTokenCount : null,
  };
}

export function createChatGenerationService(deps: {
  client?: ChatGenerationProviderClient;
  apiKeyProvider?: () => string | undefined;
  model?: string;
  defaultTemperature?: number;
  defaultMaxOutputTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
} = {}): ChatGenerationService {
  const defaultModel = deps.model ?? env.GEMINI_CHAT_MODEL ?? DEFAULT_CHAT_MODEL;
  const defaultTemperature =
    deps.defaultTemperature ?? env.GEMINI_CHAT_TEMPERATURE;
  const defaultMaxOutputTokens =
    deps.defaultMaxOutputTokens ?? env.GEMINI_CHAT_MAX_OUTPUT_TOKENS;
  const timeoutMs = deps.timeoutMs ?? env.GEMINI_CHAT_TIMEOUT_MS;
  const maxRetries = deps.maxRetries ?? 2;
  const baseRetryDelayMs = deps.baseRetryDelayMs ?? 400;
  const randomFn = deps.randomFn ?? Math.random;
  const sleepFn = deps.sleepFn;
  const client =
    deps.client ??
    createDefaultChatClient(deps.apiKeyProvider ?? (() => env.GEMINI_API_KEY));

  return {
    model: defaultModel,
    defaultTemperature,
    defaultMaxOutputTokens,

    async generateAnswer(
      input: GenerateChatInput,
    ): Promise<GenerateChatResult> {
      const model = input.model ?? defaultModel;
      const temperature = input.temperature ?? defaultTemperature;
      const maxOutputTokens =
        input.maxOutputTokens ?? defaultMaxOutputTokens;

      validateChatInput(input, temperature, maxOutputTokens);

      const sdkContents = toSdkContents(input.contents);

      let response: GenerateContentResponse;
      try {
        response = await executeWithProviderRetries(
          () =>
            runWithAbortTimeout(
              timeoutMs,
              (abortSignal) =>
                client.generateContent({
                  model,
                  contents: sdkContents,
                  config: {
                    systemInstruction: input.systemInstruction,
                    temperature,
                    maxOutputTokens,
                    abortSignal,
                  },
                }),
              "Chat generation request timed out",
            ),
          {
            maxRetries,
            baseRetryDelayMs,
            randomFn,
            ...(sleepFn ? { sleepFn } : {}),
          },
        );
      } catch (error) {
        throw mapGeminiProviderError(error, {
          operation: "Gemini chat generation",
          logContext: { model, turnCount: input.contents.length },
          codes: {
            rateLimited: "CHAT_RATE_LIMITED",
            timeout: "CHAT_TIMEOUT",
            authFailed: "CHAT_PROVIDER_AUTH_FAILED",
            rejected: "CHAT_PROVIDER_REJECTED",
            providerError: "CHAT_PROVIDER_ERROR",
          },
          messages: {
            rateLimited:
              "Chat model rate limit exceeded. Please try again later.",
            timeout: "Chat generation request timed out",
            authFailed: "Chat provider authentication failed",
            rejected: "Chat provider rejected the generation request",
            providerError: "Failed to generate chat response from provider",
          },
        });
      }

      const rawText =
        typeof response.text === "string"
          ? response.text
          : extractCandidateText(response);
      const trimmedText = rawText.trim();
      const finishReason = response.candidates?.[0]?.finishReason
        ? String(response.candidates[0].finishReason)
        : null;

      if (trimmedText.length === 0) {
        const blockReason = response.promptFeedback?.blockReason
          ? String(response.promptFeedback.blockReason)
          : null;
        logger.warn(
          {
            model,
            turnCount: input.contents.length,
            finishReason,
            blockReason,
          },
          "Gemini chat generation returned empty text",
        );
        throw new AppError(
          502,
          "CHAT_EMPTY_RESPONSE",
          "Language model returned an empty response",
        );
      }

      const usage = extractUsageMetadata(response);

      logger.info(
        {
          model,
          turnCount: input.contents.length,
          finishReason,
          promptTokenCount: usage?.promptTokenCount ?? null,
          candidatesTokenCount: usage?.candidatesTokenCount ?? null,
          totalTokenCount: usage?.totalTokenCount ?? null,
        },
        "Gemini chat generation completed",
      );

      return {
        text: trimmedText,
        model,
        usage,
        finishReason,
      };
    },
  };
}

export const defaultChatGenerationService = createChatGenerationService();
