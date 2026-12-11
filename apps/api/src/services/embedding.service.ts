import { GoogleGenAI, type EmbedContentResponse } from "@google/genai";
import { env } from "../config/env.js";
import { AppError } from "../utils/appError.js";
import {
  executeWithProviderRetries,
  mapGeminiProviderError,
  runWithAbortTimeout,
} from "../utils/geminiHelpers.js";

export const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-001" as const;
export const REQUIRED_EMBEDDING_DIMENSIONS = 1536;
export const GEMINI_NATIVE_FULL_DIMENSIONS = 3072;
export const MAX_GEMINI_EMBEDDING_BATCH_SIZE = 100;

export const EMBEDDING_TASK_TYPES = {
  DOCUMENT: "RETRIEVAL_DOCUMENT",
  QUERY: "RETRIEVAL_QUERY",
} as const;

export type EmbeddingTaskType =
  (typeof EMBEDDING_TASK_TYPES)[keyof typeof EMBEDDING_TASK_TYPES];

export interface EmbeddingProviderClient {
  embedContents(params: {
    model: string;
    contents: string[];
    taskType: EmbeddingTaskType;
    outputDimensionality: number;
    abortSignal?: AbortSignal;
  }): Promise<EmbedContentResponse>;
}

export interface EmbedBatchOptions {
  model?: string;
  taskType?: EmbeddingTaskType;
}

export interface EmbedTextsOptions extends EmbedBatchOptions {
  batchSize?: number;
}

export interface EmbedQueryOptions {
  model?: string;
}

export interface EmbeddingService {
  readonly model: string;
  readonly dimensions: number;
  readonly defaultBatchSize: number;
  embedBatch(inputs: string[], options?: EmbedBatchOptions): Promise<number[][]>;
  embedTexts(inputs: string[], options?: EmbedTextsOptions): Promise<number[][]>;
  embedQuery(query: string, options?: EmbedQueryOptions): Promise<number[]>;
}

function createDefaultProviderClient(): EmbeddingProviderClient {
  let cachedClient: GoogleGenAI | null = null;
  let cachedKey: string | undefined;

  return {
    async embedContents(params) {
      const apiKey = env.GEMINI_API_KEY;
      if (!apiKey) {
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

      return cachedClient.models.embedContent({
        model: params.model,
        contents: params.contents,
        config: {
          taskType: params.taskType,
          outputDimensionality: params.outputDimensionality,
          ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
        },
      });
    },
  };
}

function validateBatchInputs(inputs: string[]): void {
  for (let i = 0; i < inputs.length; i += 1) {
    const value = inputs[i];
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new AppError(
        400,
        "INVALID_EMBEDDING_INPUT",
        `Embedding input at index ${i} must be a non-empty string`,
      );
    }
  }
}

function l2NormalizeTruncatedVector(
  values: number[],
  expectedDimensions: number,
): number[] {
  let sumSquares = 0;
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new AppError(
        502,
        "INVALID_EMBEDDING_VECTOR",
        "Embedding vector contains non-numeric or non-finite values",
      );
    }
    sumSquares += val * val;
  }

  const norm = Math.sqrt(sumSquares);
  if (!Number.isFinite(norm) || norm <= 0) {
    throw new AppError(
      502,
      "INVALID_EMBEDDING_VECTOR",
      "Embedding vector has zero or non-finite L2 norm",
    );
  }

  // Gemini gemini-embedding-001 normalizes 3072-dim outputs automatically,
  // whereas truncated Matryoshka outputs (e.g. 1536) require L2 normalization.
  if (
    expectedDimensions < GEMINI_NATIVE_FULL_DIMENSIONS &&
    Math.abs(norm - 1) > 1e-6
  ) {
    const normalized = new Array<number>(values.length);
    for (let i = 0; i < values.length; i += 1) {
      const scaled = values[i]! / norm;
      if (!Number.isFinite(scaled)) {
        throw new AppError(
          502,
          "INVALID_EMBEDDING_VECTOR",
          "Normalized embedding vector contains non-finite values",
        );
      }
      normalized[i] = scaled;
    }
    return normalized;
  }

  return values;
}

function validateAndNormalizeEmbeddingResponse(
  response: EmbedContentResponse,
  expectedCount: number,
  expectedDimensions: number,
): number[][] {
  if (!response || !Array.isArray(response.embeddings)) {
    throw new AppError(
      502,
      "INVALID_EMBEDDING_RESPONSE",
      "Embedding provider returned a malformed response payload",
    );
  }

  if (response.embeddings.length !== expectedCount) {
    throw new AppError(
      502,
      "INVALID_EMBEDDING_RESPONSE",
      `Embedding provider returned ${response.embeddings.length} vectors for ${expectedCount} inputs`,
    );
  }

  const vectors: number[][] = [];
  for (let i = 0; i < response.embeddings.length; i += 1) {
    const item = response.embeddings[i];
    if (!item || !Array.isArray(item.values)) {
      throw new AppError(
        502,
        "INVALID_EMBEDDING_RESPONSE",
        "Embedding response is missing vector values",
      );
    }

    if (item.values.length !== expectedDimensions) {
      throw new AppError(
        502,
        "INVALID_EMBEDDING_DIMENSIONS",
        `Expected ${expectedDimensions} embedding dimensions, received ${item.values.length}`,
      );
    }

    vectors.push(l2NormalizeTruncatedVector(item.values, expectedDimensions));
  }

  return vectors;
}

export function createEmbeddingService(deps: {
  client?: EmbeddingProviderClient;
  model?: string;
  dimensions?: number;
  defaultBatchSize?: number;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
} = {}): EmbeddingService {
  const defaultModel = deps.model ?? env.GEMINI_EMBEDDING_MODEL;
  const outputDimensionality = deps.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;
  const defaultBatchSize = deps.defaultBatchSize ?? env.GEMINI_EMBEDDING_BATCH_SIZE;
  const timeoutMs = deps.timeoutMs ?? env.GEMINI_EMBEDDING_TIMEOUT_MS;
  const maxRetries = deps.maxRetries ?? 2;
  const baseRetryDelayMs = deps.baseRetryDelayMs ?? 400;
  const randomFn = deps.randomFn ?? Math.random;
  const sleepFn =
    deps.sleepFn ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const client = deps.client ?? createDefaultProviderClient();

  return {
    model: defaultModel,
    dimensions: outputDimensionality,
    defaultBatchSize,

    async embedBatch(
      inputs: string[],
      options: EmbedBatchOptions = {},
    ): Promise<number[][]> {
      if (inputs.length === 0) {
        return [];
      }

      if (inputs.length > MAX_GEMINI_EMBEDDING_BATCH_SIZE) {
        throw new AppError(
          400,
          "INVALID_EMBEDDING_BATCH_SIZE",
          `Embedding batch size cannot exceed ${MAX_GEMINI_EMBEDDING_BATCH_SIZE}`,
        );
      }

      validateBatchInputs(inputs);

      const model = options.model ?? defaultModel;
      const taskType = options.taskType ?? EMBEDDING_TASK_TYPES.DOCUMENT;

      try {
        const response = await executeWithProviderRetries(
          () =>
            runWithAbortTimeout(
              timeoutMs,
              (abortSignal) =>
                client.embedContents({
                  model,
                  contents: inputs,
                  taskType,
                  outputDimensionality,
                  abortSignal,
                }),
              "Embedding request timed out",
            ),
          { maxRetries, baseRetryDelayMs, randomFn, sleepFn },
        );
        return validateAndNormalizeEmbeddingResponse(
          response,
          inputs.length,
          outputDimensionality,
        );
      } catch (error) {
        throw mapGeminiProviderError(error, {
          operation: "Gemini embeddings",
          logContext: { model, taskType, batchSize: inputs.length },
          codes: {
            rateLimited: "EMBEDDING_RATE_LIMITED",
            timeout: "EMBEDDING_TIMEOUT",
            authFailed: "EMBEDDING_PROVIDER_AUTH_FAILED",
            rejected: "EMBEDDING_PROVIDER_REJECTED",
            providerError: "EMBEDDING_PROVIDER_ERROR",
          },
          messages: {
            rateLimited:
              "Embedding provider rate limit exceeded. Please try again later.",
            timeout: "Embedding generation request timed out",
            authFailed: "Embedding provider authentication failed",
            rejected: "Embedding provider rejected the input batch",
            providerError: "Failed to generate embeddings from provider",
          },
        });
      }
    },

    async embedTexts(
      inputs: string[],
      options: EmbedTextsOptions = {},
    ): Promise<number[][]> {
      if (inputs.length === 0) {
        return [];
      }

      const batchSize = options.batchSize ?? defaultBatchSize;
      if (
        !Number.isInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > MAX_GEMINI_EMBEDDING_BATCH_SIZE
      ) {
        throw new AppError(
          400,
          "INVALID_EMBEDDING_BATCH_SIZE",
          `batchSize must be an integer between 1 and ${MAX_GEMINI_EMBEDDING_BATCH_SIZE}`,
        );
      }

      const vectors: number[][] = [];
      for (let i = 0; i < inputs.length; i += batchSize) {
        const batch = inputs.slice(i, i + batchSize);
        const batchVectors = await this.embedBatch(batch, {
          ...(options.model ? { model: options.model } : {}),
          ...(options.taskType ? { taskType: options.taskType } : {}),
        });
        vectors.push(...batchVectors);
      }

      return vectors;
    },

    async embedQuery(
      query: string,
      options: EmbedQueryOptions = {},
    ): Promise<number[]> {
      const vectors = await this.embedBatch([query], {
        ...(options.model ? { model: options.model } : {}),
        taskType: EMBEDDING_TASK_TYPES.QUERY,
      });
      const vector = vectors[0];
      if (!vector) {
        throw new AppError(
          502,
          "INVALID_EMBEDDING_RESPONSE",
          "Embedding provider returned no query vector",
        );
      }
      return vector;
    },
  };
}

export const defaultEmbeddingService = createEmbeddingService();
