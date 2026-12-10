import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { ApiErrorResponse } from "../types/api.js";

export function createUploadRateLimiter(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? "anonymous",
    handler: (_req, res) => {
      const body: ApiErrorResponse = {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: "Too many upload requests. Please try again later.",
        },
      };
      res.status(429).json(body);
    },
  });
}
