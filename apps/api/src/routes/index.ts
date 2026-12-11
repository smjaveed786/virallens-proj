import { Router, type RequestHandler } from "express";
import type { RateLimitConfigOverrides } from "../middleware/rateLimit.js";
import {
  createAuthMiddleware,
  verifySupabaseToken,
} from "../middleware/authenticate.js";
import type { ConversationsRepository } from "../repositories/conversations.repository.js";
import type { ChatService } from "../services/chat.service.js";
import type { DocumentsService } from "../services/documents.service.js";
import type { ProfileService } from "../services/profile.service.js";
import type { SearchService } from "../services/search.service.js";
import type { TokenVerifier } from "../types/auth.js";
import { createAuthRouter } from "./auth.routes.js";
import {
  createChatRouter,
  createConversationsRouter,
} from "./chat.routes.js";
import { createDocumentsRouter } from "./documents.routes.js";
import healthRouter from "./health.routes.js";
import { createProfileRouter } from "./profile.routes.js";
import { createSearchRouter } from "./search.routes.js";

export interface ApiRouterOptions {
  tokenVerifier?: TokenVerifier;
  profileService?: ProfileService;
  documentsService?: DocumentsService;
  searchService?: SearchService;
  chatService?: ChatService;
  conversationsRepository?: ConversationsRepository;
  uploadMiddleware?: RequestHandler;
  enableRateLimiting?: boolean;
  uploadRateLimitOptions?: RateLimitConfigOverrides;
  extractRateLimitOptions?: RateLimitConfigOverrides;
  embedRateLimitOptions?: RateLimitConfigOverrides;
  searchRateLimitOptions?: RateLimitConfigOverrides;
  chatRateLimitOptions?: RateLimitConfigOverrides;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const apiRouter = Router();
  const authMiddleware = createAuthMiddleware(
    options.tokenVerifier ?? verifySupabaseToken,
  );

  apiRouter.use("/health", healthRouter);
  apiRouter.use("/auth", createAuthRouter(authMiddleware));
  apiRouter.use(
    "/profile",
    createProfileRouter(authMiddleware, options.profileService),
  );
  apiRouter.use(
    "/documents",
    createDocumentsRouter(authMiddleware, {
      ...(options.documentsService
        ? { documentsService: options.documentsService }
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
    }),
  );
  apiRouter.use(
    "/search",
    createSearchRouter(authMiddleware, {
      ...(options.searchService
        ? { searchService: options.searchService }
        : {}),
      ...(options.enableRateLimiting !== undefined
        ? { enableRateLimiting: options.enableRateLimiting }
        : {}),
      ...(options.searchRateLimitOptions
        ? { searchRateLimitOptions: options.searchRateLimitOptions }
        : {}),
    }),
  );
  apiRouter.use(
    "/chat",
    createChatRouter(authMiddleware, {
      ...(options.chatService ? { chatService: options.chatService } : {}),
      ...(options.conversationsRepository
        ? { conversationsRepository: options.conversationsRepository }
        : {}),
      ...(options.enableRateLimiting !== undefined
        ? { enableRateLimiting: options.enableRateLimiting }
        : {}),
      ...(options.chatRateLimitOptions
        ? { chatRateLimitOptions: options.chatRateLimitOptions }
        : {}),
    }),
  );
  apiRouter.use(
    "/conversations",
    createConversationsRouter(authMiddleware, {
      ...(options.chatService ? { chatService: options.chatService } : {}),
      ...(options.conversationsRepository
        ? { conversationsRepository: options.conversationsRepository }
        : {}),
    }),
  );

  return apiRouter;
}

export default createApiRouter();
