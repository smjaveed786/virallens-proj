import { ApiError } from "@google/genai";
import { logger } from "../config/logger.js";
import { AppError } from "./appError.js";

export class ProviderTimeoutError extends Error {
  constructor(message = "Provider request timed out") {
    super(message);
    this.name = "ProviderTimeoutError";
  }
}

export function getProviderErrorStatus(error: unknown): number | undefined {
  if (error instanceof ApiError) {
    return error.status;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof (error as { status?: unknown }).status === "number"
  ) {
    return (error as { status: number }).status;
  }
  return undefined;
}

export function isProviderTimeoutError(error: unknown): boolean {
  if (error instanceof ProviderTimeoutError) {
    return true;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }
  const status = getProviderErrorStatus(error);
  return status === 408 || status === 504;
}

export function isRetryableProviderError(error: unknown): boolean {
  if (error instanceof AppError) {
    return false;
  }
  if (isProviderTimeoutError(error)) {
    return true;
  }
  const status = getProviderErrorStatus(error);
  if (status !== undefined) {
    return status === 429 || (status >= 500 && status <= 599);
  }
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      /network|fetch|reset|econn|etimedout/i.test(error.message))
  );
}

export async function runWithAbortTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMessage?: string,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new ProviderTimeoutError(timeoutMessage);
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export interface RetryConfig {
  maxRetries: number;
  baseRetryDelayMs: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

export async function executeWithProviderRetries<T>(
  fn: () => Promise<T>,
  config: RetryConfig,
): Promise<T> {
  const randomFn = config.randomFn ?? Math.random;
  const sleepFn =
    config.sleepFn ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastError: unknown;
  for (let attempt = 0; attempt <= config.maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < config.maxRetries && isRetryableProviderError(error)) {
        const backoffMs = config.baseRetryDelayMs * 2 ** attempt;
        const jitterMs = Math.floor(
          randomFn() * config.baseRetryDelayMs * 0.5,
        );
        await sleepFn(backoffMs + jitterMs);
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}

export interface SafeErrorMappingOptions {
  operation: string;
  logContext: Record<string, unknown>;
  codes: {
    rateLimited: string;
    timeout: string;
    authFailed: string;
    rejected: string;
    providerError: string;
  };
  messages: {
    rateLimited: string;
    timeout: string;
    authFailed: string;
    rejected: string;
    providerError: string;
  };
}

/**
 * Converts unknown Gemini SDK errors into safe AppError instances without
 * logging or returning raw provider errors, prompts, or API keys.
 */
export function mapGeminiProviderError(
  error: unknown,
  options: SafeErrorMappingOptions,
): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const providerStatus = getProviderErrorStatus(error);

  if (providerStatus === 429) {
    logger.warn(
      { ...options.logContext, providerStatus },
      `${options.operation} rate limit exceeded`,
    );
    return new AppError(429, options.codes.rateLimited, options.messages.rateLimited);
  }

  if (isProviderTimeoutError(error)) {
    logger.warn(
      {
        ...options.logContext,
        ...(providerStatus !== undefined ? { providerStatus } : {}),
      },
      `${options.operation} request timed out`,
    );
    return new AppError(504, options.codes.timeout, options.messages.timeout);
  }

  if (providerStatus === 401 || providerStatus === 403) {
    logger.error(
      { ...options.logContext, providerStatus },
      `${options.operation} authentication failed`,
    );
    return new AppError(502, options.codes.authFailed, options.messages.authFailed);
  }

  if (providerStatus === 400 || providerStatus === 422) {
    logger.warn(
      { ...options.logContext, providerStatus },
      `${options.operation} rejected request`,
    );
    return new AppError(502, options.codes.rejected, options.messages.rejected);
  }

  logger.error(
    {
      ...options.logContext,
      ...(providerStatus !== undefined ? { providerStatus } : {}),
    },
    `${options.operation} request failed`,
  );

  return new AppError(
    502,
    options.codes.providerError,
    options.messages.providerError,
  );
}
