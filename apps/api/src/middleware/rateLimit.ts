import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { ApiErrorResponse } from "../types/api.js";

export interface UserRateLimiterOptions {
  windowMs: number;
  limit: number;
  message: string;
}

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

export function createUploadRateLimiter(): RequestHandler {
  return createUserRateLimiter({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    message: "Too many upload requests. Please try again later.",
  });
}

export function createChatRateLimiter(
  overrides: { windowMs?: number; limit?: number } = {},
): RequestHandler {
  return createUserRateLimiter({
    windowMs: overrides.windowMs ?? 60 * 1000,
    limit: overrides.limit ?? 20,
    message: "Too many chat requests. Please try again later.",
  });
}
