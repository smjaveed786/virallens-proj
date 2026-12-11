import { Router, type RequestHandler } from "express";
import { createChatController } from "../controllers/chat.controller.js";
import {
  createChatRateLimiter,
  type RateLimitConfigOverrides,
} from "../middleware/rateLimit.js";
import type { ConversationsRepository } from "../repositories/conversations.repository.js";
import type { ChatService } from "../services/chat.service.js";

export interface ChatRouterOptions {
  chatService?: ChatService;
  conversationsRepository?: ConversationsRepository;
  enableRateLimiting?: boolean;
  chatRateLimitOptions?: RateLimitConfigOverrides;
}

/**
 * Creates the Express router for grounded RAG chat endpoints (`/api/chat`).
 */
export function createChatRouter(
  authMiddleware: RequestHandler,
  options: ChatRouterOptions = {},
): Router {
  const router = Router();
  const controller = createChatController({
    ...(options.chatService ? { chatService: options.chatService } : {}),
    ...(options.conversationsRepository
      ? { conversationsRepository: options.conversationsRepository }
      : {}),
  });

  const middlewares: RequestHandler[] = [authMiddleware];
  if (options.enableRateLimiting !== false) {
    middlewares.push(createChatRateLimiter(options.chatRateLimitOptions));
  }

  router.post("/", ...middlewares, controller.askQuestion);

  return router;
}

/**
 * Creates the Express router for conversation history and lifecycle endpoints (`/api/conversations`).
 */
export function createConversationsRouter(
  authMiddleware: RequestHandler,
  options: Pick<
    ChatRouterOptions,
    "chatService" | "conversationsRepository"
  > = {},
): Router {
  const router = Router();
  const controller = createChatController({
    ...(options.chatService ? { chatService: options.chatService } : {}),
    ...(options.conversationsRepository
      ? { conversationsRepository: options.conversationsRepository }
      : {}),
  });

  router.get("/", authMiddleware, controller.listConversations);
  router.get("/:id", authMiddleware, controller.getConversation);
  router.delete("/:id", authMiddleware, controller.deleteConversation);

  return router;
}
