import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { corsOrigins, env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFoundHandler } from "./middleware/notFound.js";
import { createApiRouter, type ApiRouterOptions } from "./routes/index.js";

export interface CreateAppOptions extends ApiRouterOptions {
  enableRequestLogging?: boolean;
  trustProxy?: boolean | number;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", options.trustProxy ?? env.TRUST_PROXY);
  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: env.JSON_BODY_LIMIT }));
  app.use(express.urlencoded({ extended: true, limit: env.JSON_BODY_LIMIT }));

  if (options.enableRequestLogging !== false) {
    app.use(
      pinoHttp({
        logger,
        quietReqLogger: true,
      }),
    );
  }

  app.use(
    "/api",
    createApiRouter({
      ...(options.tokenVerifier
        ? { tokenVerifier: options.tokenVerifier }
        : {}),
      ...(options.profileService
        ? { profileService: options.profileService }
        : {}),
      ...(options.documentsService
        ? { documentsService: options.documentsService }
        : {}),
      ...(options.searchService
        ? { searchService: options.searchService }
        : {}),
      ...(options.chatService ? { chatService: options.chatService } : {}),
      ...(options.conversationsRepository
        ? { conversationsRepository: options.conversationsRepository }
        : {}),
      ...(options.uploadMiddleware
        ? { uploadMiddleware: options.uploadMiddleware }
        : {}),
      ...(options.enableRateLimiting !== undefined
        ? { enableRateLimiting: options.enableRateLimiting }
        : {}),
      ...(options.uploadRateLimitOptions
        ? { uploadRateLimitOptions: options.uploadRateLimitOptions }
        : {}),
      ...(options.extractRateLimitOptions
        ? { extractRateLimitOptions: options.extractRateLimitOptions }
        : {}),
      ...(options.embedRateLimitOptions
        ? { embedRateLimitOptions: options.embedRateLimitOptions }
        : {}),
      ...(options.searchRateLimitOptions
        ? { searchRateLimitOptions: options.searchRateLimitOptions }
        : {}),
      ...(options.chatRateLimitOptions
        ? { chatRateLimitOptions: options.chatRateLimitOptions }
        : {}),
    }),
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
