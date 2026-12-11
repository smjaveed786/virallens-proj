import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { ApiErrorResponse } from "../types/api.js";

export interface UserRateLimiterOptions {
  windowMs: number;
  limit: number;
  message: string;
}

export interface RateLimitConfigOverrides {
  windowMs?: number;
  limit?: number;
}

export const DEFAULT_UPLOAD_RATE_LIMIT: Readonly<UserRateLimiterOptions> = {
  windowMs: 15 * 60 * 1000,
  limit: 30,
  message: "Too many upload requests. Please try again later.",
};

export const DEFAULT_EXTRACT_RATE_LIMIT: Readonly<UserRateLimiterOptions> = {
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: "Too many document extraction requests. Please try again later.",
};

export const DEFAULT_EMBED_RATE_LIMIT: Readonly<UserRateLimiterOptions> = {
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: "Too many document embedding requests. Please try again later.",
};

export const DEFAULT_SEARCH_RATE_LIMIT: Readonly<UserRateLimiterOptions> = {
  windowMs: 60 * 1000,
  limit: 30,
  message: "Too many search requests. Please try again later.",
};

export const DEFAULT_CHAT_RATE_LIMIT: Readonly<UserRateLimiterOptions> = {
  windowMs: 60 * 1000,
  limit: 20,
  message: "Too many chat requests. Please try again later.",
};

/**
 * Builds an authenticated per-user rate limiter keyed on `req.auth.userId`.
 *
 * Important operational boundaries:
 * - Mount only AFTER `authMiddleware` so rate-limit keys use the verified JWT
 *   user ID and unauthenticated requests fail closed with HTTP 401 first.
 * - Uses `express-rate-limit`'s default process-local in-memory store, which is
 *   intended for a single API instance; multi-instance horizontal scaling would
 *   require a shared external store (e.g., Redis).
 */
export function createUserRateLimiter(
  options: UserRateLimiterOptions,
): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? "anonymous",
    handler: (_req, res) => {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: options.message,
        },
      };
      res.status(429).json(body);
    },
  });
}

function createEndpointRateLimiter(
  defaults: Readonly<UserRateLimiterOptions>,
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createUserRateLimiter({
    windowMs: overrides.windowMs ?? defaults.windowMs,
    limit: overrides.limit ?? defaults.limit,
    message: defaults.message,
  });
}

export function createUploadRateLimiter(
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createEndpointRateLimiter(DEFAULT_UPLOAD_RATE_LIMIT, overrides);
}

export function createExtractRateLimiter(
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createEndpointRateLimiter(DEFAULT_EXTRACT_RATE_LIMIT, overrides);
}

export function createEmbedRateLimiter(
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createEndpointRateLimiter(DEFAULT_EMBED_RATE_LIMIT, overrides);
}

export function createSearchRateLimiter(
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createEndpointRateLimiter(DEFAULT_SEARCH_RATE_LIMIT, overrides);
}

export function createChatRateLimiter(
  overrides: RateLimitConfigOverrides = {},
): RequestHandler {
  return createEndpointRateLimiter(DEFAULT_CHAT_RATE_LIMIT, overrides);
}
