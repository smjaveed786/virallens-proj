import type { Request, Response } from "express";
import { z } from "zod";
import {
  defaultConversationsRepository,
  MAX_CONVERSATION_PAGE_LIMIT,
  MAX_MESSAGE_HISTORY_LIMIT,
  type ConversationsRepository,
} from "../repositories/conversations.repository.js";
import {
  DEFAULT_CHAT_TOP_K,
  defaultChatService,
  MAX_CHAT_MESSAGE_LENGTH,
  MAX_CHAT_TOP_K,
  MIN_CHAT_MESSAGE_LENGTH,
  type ChatService,
} from "../services/chat.service.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type { ConversationRecord, MessageRecord } from "../types/chat.js";
import type { PaginationMeta } from "../types/documents.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { AppError } from "../utils/appError.js";

// Client-supplied userId / user_id fields are stripped; identity comes strictly from req.auth.
const chatBodySchema = z
  .object({
    message: z
      .string({ error: "Message string is required" })
      .trim()
      .min(MIN_CHAT_MESSAGE_LENGTH, "Message cannot be empty")
      .max(
        MAX_CHAT_MESSAGE_LENGTH,
        `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer`,
      ),
    conversationId: z
      .string()
      .uuid("Invalid conversation ID format")
      .optional(),
    documentId: z.string().uuid("Invalid document ID format").optional(),
    versionId: z.string().uuid("Invalid version ID format").optional(),
    topK: z.coerce
      .number()
      .int("topK must be an integer")
      .min(1, "topK must be at least 1")
      .max(MAX_CHAT_TOP_K, `topK cannot exceed ${MAX_CHAT_TOP_K}`)
      .default(DEFAULT_CHAT_TOP_K),
  })
  .refine(
    (data) =>
      !(
        data.versionId !== undefined &&
        data.documentId === undefined &&
        data.conversationId === undefined
      ),
    {
      message:
        "documentId or conversationId is required when versionId is specified",
      path: ["versionId"],
    },
  );

const listConversationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_CONVERSATION_PAGE_LIMIT)
    .default(20),
});

const conversationIdParamsSchema = z.object({
  id: z.string().uuid("Invalid conversation ID format"),
});

const getConversationQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MESSAGE_HISTORY_LIMIT)
    .default(50),
});

function formatZodIssues(issues: z.ZodIssue[]) {
  return issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

function requireAuth(req: Request): AuthenticatedUser {
  if (!req.auth) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required");
  }
  return req.auth;
}

function parseSchema<T extends z.ZodTypeAny>(
  schema: T,
  input: unknown,
  errorMessage: string,
): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      errorMessage,
      formatZodIssues(parsed.error.issues),
    );
  }
  return parsed.data;
}

function toConversationDto(record: ConversationRecord) {
  return {
    id: record.id,
    documentId: record.documentId,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toMessageDto(record: MessageRecord) {
  return {
    id: record.id,
    conversationId: record.conversationId,
    role: record.role,
    content: record.content,
    citations: record.citations,
    tokenUsage: record.tokenUsage,
    createdAt: record.createdAt,
  };
}

function buildPaginationMeta(
  page: number,
  limit: number,
  total: number,
): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPreviousPage: page > 1 && total > 0,
  };
}

export interface ChatControllerDeps {
  chatService?: ChatService;
  conversationsRepository?: ConversationsRepository;
}

/**
 * Creates Express HTTP handlers for grounded RAG chat and conversation management.
 */
export function createChatController(deps: ChatControllerDeps = {}) {
  const chatService = deps.chatService ?? defaultChatService;
  const conversationsRepository =
    deps.conversationsRepository ?? defaultConversationsRepository;

  return {
    async askQuestion(req: Request, res: Response): Promise<void> {
      const auth = requireAuth(req);
      const body = parseSchema(
        chatBodySchema,
        req.body ?? {},
        "Invalid chat request body",
      );

      const result = await chatService.askQuestion(auth, {
        message: body.message,
        topK: body.topK,
        ...(body.conversationId !== undefined
          ? { conversationId: body.conversationId }
          : {}),
        ...(body.documentId !== undefined
          ? { documentId: body.documentId }
          : {}),
        ...(body.versionId !== undefined ? { versionId: body.versionId } : {}),
      });

      sendSuccess(
        res,
        {
          conversationId: result.conversationId,
          conversation: toConversationDto(result.conversation),
          answer: result.answer,
          userMessage: toMessageDto(result.userMessage),
          assistantMessage: toMessageDto(result.assistantMessage),
          citations: result.citations,
          insufficientContext: result.insufficientContext,
          retrieval: result.retrieval,
          generation: result.generation,
        },
        200,
      );
    },

    async listConversations(req: Request, res: Response): Promise<void> {
      const auth = requireAuth(req);
      const query = parseSchema(
        listConversationsQuerySchema,
        req.query,
        "Invalid pagination parameters",
      );

      const { conversations, total } =
        await conversationsRepository.listConversations(auth, {
          page: query.page,
          limit: query.limit,
        });

      sendSuccess(
        res,
        {
          conversations: conversations.map(toConversationDto),
          pagination: buildPaginationMeta(query.page, query.limit, total),
        },
        200,
      );
    },

    async getConversation(req: Request, res: Response): Promise<void> {
      const auth = requireAuth(req);
      const params = parseSchema(
        conversationIdParamsSchema,
        req.params,
        "Invalid conversation ID",
      );
      const query = parseSchema(
        getConversationQuerySchema,
        req.query,
        "Invalid conversation query parameters",
      );

      const conversation = await conversationsRepository.findConversationById(
        auth,
        params.id,
      );

      if (!conversation) {
        throw new AppError(
          404,
          "CONVERSATION_NOT_FOUND",
          "Conversation not found",
        );
      }

      const messages = await conversationsRepository.listMessages(auth, {
        conversationId: params.id,
        limit: query.limit,
      });

      sendSuccess(
        res,
        {
          conversation: toConversationDto(conversation),
          messages: messages.map(toMessageDto),
        },
        200,
      );
    },

    async deleteConversation(req: Request, res: Response): Promise<void> {
      const auth = requireAuth(req);
      const params = parseSchema(
        conversationIdParamsSchema,
        req.params,
        "Invalid conversation ID",
      );

      await conversationsRepository.deleteConversation(auth, params.id);

      sendSuccess(
        res,
        {
          deletedConversationId: params.id,
        },
        200,
      );
    },
  };
}
