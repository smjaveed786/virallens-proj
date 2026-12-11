import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { logger } from "../config/logger.js";
import { createSupabaseUserClient } from "../config/supabase.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type {
  ChatCitation,
  ChatMessageRole,
  ChatTokenUsage,
  ConversationRecord,
  MessageRecord,
} from "../types/chat.js";
import { AppError } from "../utils/appError.js";

export type UserScopedDbClient = Pick<SupabaseClient, "from">;

export const DEFAULT_CONVERSATION_TITLE = "New Conversation";
export const MAX_CONVERSATION_TITLE_LENGTH = 200;
export const DEFAULT_MESSAGE_HISTORY_LIMIT = 20;
export const MAX_MESSAGE_HISTORY_LIMIT = 100;
export const MAX_CONVERSATION_PAGE_LIMIT = 100;

export interface CreateConversationInput {
  title?: string;
  documentId?: string | null;
}

export interface ListConversationsInput {
  page: number;
  limit: number;
}

export interface ListMessagesInput {
  conversationId: string;
  limit?: number;
}

export interface AppendMessageInput {
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  citations?: ChatCitation[];
  tokenUsage?: ChatTokenUsage | null;
}

export interface AppendMessagePairInput {
  conversationId: string;
  userContent: string;
  assistantContent: string;
  citations?: ChatCitation[];
  tokenUsage?: ChatTokenUsage | null;
}

export interface ConversationsRepository {
  createConversation(
    auth: AuthenticatedUser,
    input?: CreateConversationInput,
  ): Promise<ConversationRecord>;
  findConversationById(
    auth: AuthenticatedUser,
    conversationId: string,
  ): Promise<ConversationRecord | null>;
  listConversations(
    auth: AuthenticatedUser,
    input: ListConversationsInput,
  ): Promise<{ conversations: ConversationRecord[]; total: number }>;
  listMessages(
    auth: AuthenticatedUser,
    input: ListMessagesInput,
  ): Promise<MessageRecord[]>;
  appendMessage(
    auth: AuthenticatedUser,
    input: AppendMessageInput,
  ): Promise<{ message: MessageRecord; conversationUpdatedAt: string }>;
  appendMessagePair(
    auth: AuthenticatedUser,
    input: AppendMessagePairInput,
  ): Promise<{
    userMessage: MessageRecord;
    assistantMessage: MessageRecord;
    conversationUpdatedAt: string;
  }>;
  deleteConversation(
    auth: AuthenticatedUser,
    conversationId: string,
  ): Promise<void>;
}

interface ConversationRow {
  id: string;
  user_id: string;
  document_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: ChatMessageRole;
  content: string;
  citations: ChatCitation[] | null;
  token_usage: ChatTokenUsage | null;
  created_at: string;
}

const uuidSchema = z.string().uuid();
const roleSchema = z.enum(["user", "assistant", "system"]);

const citationSchema = z.object({
  sourceIndex: z.number().int().min(1),
  chunkId: z.string().min(1),
  documentId: z.string().uuid(),
  documentVersionId: z.string().uuid(),
  documentTitle: z.string(),
  fileName: z.string(),
  pageNumber: z.number().int().min(1).nullable(),
  chunkIndex: z.number().int().min(0),
  similarity: z.number().finite(),
});

const tokenUsageSchema = z.object({
  promptTokenCount: z.number().int().min(0).nullable(),
  candidatesTokenCount: z.number().int().min(0).nullable(),
  totalTokenCount: z.number().int().min(0).nullable(),
});

function assertUuid(value: string, fieldName: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Invalid ${fieldName} UUID format`,
    );
  }
  return parsed.data;
}

function normalizeTitle(title?: string): string {
  if (title === undefined) {
    return DEFAULT_CONVERSATION_TITLE;
  }
  const trimmed = title.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_CONVERSATION_TITLE_LENGTH) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Conversation title must be between 1 and ${MAX_CONVERSATION_TITLE_LENGTH} characters`,
    );
  }
  return trimmed;
}

function validateNonEmptyContent(content: string, fieldName: string): string {
  if (typeof content !== "string" || content.trim().length === 0) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `${fieldName} cannot be empty`,
    );
  }
  return content;
}

function validateCitations(citations?: ChatCitation[]): ChatCitation[] {
  if (citations === undefined) {
    return [];
  }
  const parsed = z.array(citationSchema).safeParse(citations);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid citations payload");
  }
  return parsed.data;
}

function validateTokenUsage(
  tokenUsage?: ChatTokenUsage | null,
): ChatTokenUsage | null {
  if (tokenUsage === undefined || tokenUsage === null) {
    return null;
  }
  const parsed = tokenUsageSchema.safeParse(tokenUsage);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", "Invalid token usage payload");
  }
  return parsed.data;
}

function mapConversationRow(row: ConversationRow): ConversationRecord {
  return {
    id: row.id,
    userId: row.user_id,
    documentId: row.document_id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessageRow(row: MessageRow): MessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    userId: row.user_id,
    role: row.role,
    content: row.content,
    citations: Array.isArray(row.citations) ? row.citations : [],
    tokenUsage: row.token_usage ?? null,
    createdAt: row.created_at,
  };
}

const CONVERSATION_COLUMNS =
  "id, user_id, document_id, title, created_at, updated_at";
const MESSAGE_COLUMNS =
  "id, conversation_id, user_id, role, content, citations, token_usage, created_at";

export class SupabaseConversationsRepository
  implements ConversationsRepository
{
  // Ensures strictly increasing message/update timestamps even for sub-millisecond calls in one process.
  private lastTimestampMs = 0;

  constructor(
    private readonly getUserClient: (
      accessToken: string,
    ) => UserScopedDbClient = createSupabaseUserClient,
  ) {}

  private allocateTimestamps(minFloorMs: number, count: number): string[] {
    const startMs = Math.max(Date.now(), minFloorMs, this.lastTimestampMs + 1);
    this.lastTimestampMs = startMs + count - 1;
    return Array.from({ length: count }, (_, idx) =>
      new Date(startMs + idx).toISOString(),
    );
  }

  async createConversation(
    auth: AuthenticatedUser,
    input: CreateConversationInput = {},
  ): Promise<ConversationRecord> {
    const title = normalizeTitle(input.title);
    const documentId =
      input.documentId !== undefined && input.documentId !== null
        ? assertUuid(input.documentId, "documentId")
        : null;

    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("conversations")
      .insert({
        user_id: auth.userId,
        document_id: documentId,
        title,
      })
      .select(CONVERSATION_COLUMNS)
      .single<ConversationRow>();

    if (error || !data) {
      if (error?.code === "42501" || error?.code === "23503") {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
      }

      logger.error(
        {
          userId: auth.userId,
          documentId,
          dbCode: error?.code ?? null,
          dbError: error?.message ?? "No row returned",
        },
        "Failed to create conversation",
      );
      throw new AppError(
        500,
        "CONVERSATION_CREATE_FAILED",
        "Failed to create conversation",
      );
    }

    return mapConversationRow(data);
  }

  async findConversationById(
    auth: AuthenticatedUser,
    conversationId: string,
  ): Promise<ConversationRecord | null> {
    const validId = assertUuid(conversationId, "conversationId");
    const supabase = this.getUserClient(auth.accessToken);

    const { data, error } = await supabase
      .from("conversations")
      .select(CONVERSATION_COLUMNS)
      .eq("id", validId)
      .eq("user_id", auth.userId)
      .maybeSingle<ConversationRow>();

    if (error) {
      logger.error(
        {
          userId: auth.userId,
          conversationId: validId,
          dbError: error.message,
        },
        "Failed to fetch conversation",
      );
      throw new AppError(
        500,
        "CONVERSATION_FETCH_FAILED",
        "Failed to load conversation",
      );
    }

    return data ? mapConversationRow(data) : null;
  }

  async listConversations(
    auth: AuthenticatedUser,
    input: ListConversationsInput,
  ): Promise<{ conversations: ConversationRecord[]; total: number }> {
    if (!Number.isInteger(input.page) || input.page < 1) {
      throw new AppError(400, "VALIDATION_ERROR", "page must be at least 1");
    }
    if (
      !Number.isInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > MAX_CONVERSATION_PAGE_LIMIT
    ) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `limit must be between 1 and ${MAX_CONVERSATION_PAGE_LIMIT}`,
      );
    }

    const supabase = this.getUserClient(auth.accessToken);
    const from = (input.page - 1) * input.limit;
    const to = from + input.limit - 1;

    const { data, count, error } = await supabase
      .from("conversations")
      .select(CONVERSATION_COLUMNS, { count: "exact" })
      .eq("user_id", auth.userId)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
      .returns<ConversationRow[]>();

    if (error) {
      if (error.code === "PGRST103") {
        const { count: exactCount, error: countError } = await supabase
          .from("conversations")
          .select("id", { count: "exact", head: true })
          .eq("user_id", auth.userId);

        if (countError) {
          logger.error(
            { userId: auth.userId, dbError: countError.message },
            "Failed to count conversations",
          );
          throw new AppError(
            500,
            "CONVERSATION_LIST_FAILED",
            "Failed to list conversations",
          );
        }

        return { conversations: [], total: exactCount ?? 0 };
      }

      logger.error(
        { userId: auth.userId, dbError: error.message },
        "Failed to list conversations",
      );
      throw new AppError(
        500,
        "CONVERSATION_LIST_FAILED",
        "Failed to list conversations",
      );
    }

    const conversations = (data ?? []).map(mapConversationRow);
    return {
      conversations,
      total: count ?? conversations.length,
    };
  }

  async listMessages(
    auth: AuthenticatedUser,
    input: ListMessagesInput,
  ): Promise<MessageRecord[]> {
    const conversationId = assertUuid(input.conversationId, "conversationId");
    const limit = input.limit ?? DEFAULT_MESSAGE_HISTORY_LIMIT;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_MESSAGE_HISTORY_LIMIT
    ) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        `Message history limit must be between 1 and ${MAX_MESSAGE_HISTORY_LIMIT}`,
      );
    }

    const existing = await this.findConversationById(auth, conversationId);
    if (!existing) {
      throw new AppError(
        404,
        "CONVERSATION_NOT_FOUND",
        "Conversation not found",
      );
    }

    const supabase = this.getUserClient(auth.accessToken);
    // Fetch the most recent `limit` rows descending, then reverse into chronological order.
    const { data, error } = await supabase
      .from("messages")
      .select(MESSAGE_COLUMNS)
      .eq("conversation_id", conversationId)
      .eq("user_id", auth.userId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit)
      .returns<MessageRow[]>();

    if (error) {
      logger.error(
        {
          userId: auth.userId,
          conversationId,
          dbError: error.message,
        },
        "Failed to list conversation messages",
      );
      throw new AppError(
        500,
        "MESSAGE_LIST_FAILED",
        "Failed to load conversation messages",
      );
    }

    return (data ?? []).map(mapMessageRow).reverse();
  }

  async appendMessage(
    auth: AuthenticatedUser,
    input: AppendMessageInput,
  ): Promise<{ message: MessageRecord; conversationUpdatedAt: string }> {
    const conversationId = assertUuid(input.conversationId, "conversationId");
    const roleParsed = roleSchema.safeParse(input.role);
    if (!roleParsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Invalid message role");
    }
    const content = validateNonEmptyContent(input.content, "content");
    const citations = validateCitations(input.citations);
    const tokenUsage = validateTokenUsage(input.tokenUsage);

    const existing = await this.findConversationById(auth, conversationId);
    if (!existing) {
      throw new AppError(
        404,
        "CONVERSATION_NOT_FOUND",
        "Conversation not found",
      );
    }

    const floorMs = new Date(existing.updatedAt).getTime() + 1;
    const [messageTimestamp, updatedAt] = this.allocateTimestamps(floorMs, 2);

    const message = await this.insertSingleMessage(auth, {
      conversationId,
      role: roleParsed.data,
      content,
      citations,
      tokenUsage,
      createdAt: messageTimestamp!,
    });

    let conversationUpdatedAt: string;
    try {
      conversationUpdatedAt = await this.touchConversationUpdatedAt(
        auth,
        conversationId,
        updatedAt,
      );
    } catch (touchError) {
      await this.rollbackInsertedMessages(auth, conversationId, [message.id]);
      throw touchError;
    }

    return { message, conversationUpdatedAt };
  }

  /**
   * Persists a user+assistant turn sequentially over PostgREST.
   * Note: PostgREST executes separate HTTP statements rather than a multi-statement
   * SQL transaction; if assistant persistence fails, a best-effort compensating
   * delete removes the newly inserted user message and surfaces rollback errors.
   */
  async appendMessagePair(
    auth: AuthenticatedUser,
    input: AppendMessagePairInput,
  ): Promise<{
    userMessage: MessageRecord;
    assistantMessage: MessageRecord;
    conversationUpdatedAt: string;
  }> {
    const conversationId = assertUuid(input.conversationId, "conversationId");
    const userContent = validateNonEmptyContent(
      input.userContent,
      "userContent",
    );
    const assistantContent = validateNonEmptyContent(
      input.assistantContent,
      "assistantContent",
    );
    const citations = validateCitations(input.citations);
    const tokenUsage = validateTokenUsage(input.tokenUsage);

    const existing = await this.findConversationById(auth, conversationId);
    if (!existing) {
      throw new AppError(
        404,
        "CONVERSATION_NOT_FOUND",
        "Conversation not found",
      );
    }

    const floorMs = new Date(existing.updatedAt).getTime() + 1;
    const [userTimestamp, assistantTimestamp, updatedAt] =
      this.allocateTimestamps(floorMs, 3);

    const userMessage = await this.insertSingleMessage(auth, {
      conversationId,
      role: "user",
      content: userContent,
      citations: [],
      tokenUsage: null,
      createdAt: userTimestamp!,
    });

    let assistantMessage: MessageRecord;
    try {
      assistantMessage = await this.insertSingleMessage(auth, {
        conversationId,
        role: "assistant",
        content: assistantContent,
        citations,
        tokenUsage,
        createdAt: assistantTimestamp!,
      });
    } catch (assistantInsertError) {
      await this.rollbackInsertedMessages(auth, conversationId, [userMessage.id]);
      throw assistantInsertError;
    }

    let conversationUpdatedAt: string;
    try {
      conversationUpdatedAt = await this.touchConversationUpdatedAt(
        auth,
        conversationId,
        updatedAt,
      );
    } catch (touchError) {
      await this.rollbackInsertedMessages(auth, conversationId, [
        userMessage.id,
        assistantMessage.id,
      ]);
      throw touchError;
    }

    return {
      userMessage,
      assistantMessage,
      conversationUpdatedAt,
    };
  }

  async deleteConversation(
    auth: AuthenticatedUser,
    conversationId: string,
  ): Promise<void> {
    const validId = assertUuid(conversationId, "conversationId");
    const supabase = this.getUserClient(auth.accessToken);

    const { data, error } = await supabase
      .from("conversations")
      .delete()
      .eq("id", validId)
      .eq("user_id", auth.userId)
      .select("id")
      .maybeSingle<{ id: string }>();

    if (error) {
      logger.error(
        {
          userId: auth.userId,
          conversationId: validId,
          dbError: error.message,
        },
        "Failed to delete conversation",
      );
      throw new AppError(
        500,
        "CONVERSATION_DELETE_FAILED",
        "Failed to delete conversation",
      );
    }

    if (!data) {
      throw new AppError(
        404,
        "CONVERSATION_NOT_FOUND",
        "Conversation not found",
      );
    }
  }

  private async insertSingleMessage(
    auth: AuthenticatedUser,
    input: {
      conversationId: string;
      role: ChatMessageRole;
      content: string;
      citations: ChatCitation[];
      tokenUsage: ChatTokenUsage | null;
      createdAt: string;
    },
  ): Promise<MessageRecord> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: input.conversationId,
        user_id: auth.userId,
        role: input.role,
        content: input.content,
        citations: input.citations,
        token_usage: input.tokenUsage,
        created_at: input.createdAt,
      })
      .select(MESSAGE_COLUMNS)
      .single<MessageRow>();

    if (error || !data) {
      logger.error(
        {
          userId: auth.userId,
          conversationId: input.conversationId,
          role: input.role,
          dbCode: error?.code ?? null,
          dbError: error?.message ?? "No row returned",
        },
        "Failed to persist conversation message",
      );
      throw new AppError(
        500,
        "MESSAGE_PERSIST_FAILED",
        "Failed to save conversation message",
      );
    }

    return mapMessageRow(data);
  }

  private async touchConversationUpdatedAt(
    auth: AuthenticatedUser,
    conversationId: string,
    explicitUpdatedAt?: string,
  ): Promise<string> {
    const supabase = this.getUserClient(auth.accessToken);
    const updatedAt = explicitUpdatedAt ?? this.allocateTimestamps(0, 1)[0]!;

    const { data, error } = await supabase
      .from("conversations")
      .update({ updated_at: updatedAt })
      .eq("id", conversationId)
      .eq("user_id", auth.userId)
      .select("updated_at")
      .maybeSingle<{ updated_at: string }>();

    if (error || !data) {
      logger.error(
        {
          userId: auth.userId,
          conversationId,
          dbError: error?.message ?? "Conversation not found during update",
        },
        "Failed to update conversation timestamp",
      );
      throw new AppError(
        500,
        "CONVERSATION_UPDATE_FAILED",
        "Failed to update conversation timestamp",
      );
    }

    return data.updated_at;
  }

  private async rollbackInsertedMessages(
    auth: AuthenticatedUser,
    conversationId: string,
    messageIds: string[],
  ): Promise<void> {
    if (messageIds.length === 0) {
      return;
    }

    const supabase = this.getUserClient(auth.accessToken);
    const { error } = await supabase
      .from("messages")
      .delete()
      .in("id", messageIds)
      .eq("conversation_id", conversationId)
      .eq("user_id", auth.userId);

    if (error) {
      logger.error(
        {
          userId: auth.userId,
          conversationId,
          messageIds,
          dbError: error.message,
        },
        "Failed to roll back partial conversation messages",
      );
      throw new AppError(
        500,
        "MESSAGE_PERSIST_ROLLBACK_FAILED",
        "Failed to save conversation turn and failed to roll back partial messages",
      );
    }
  }
}

export const defaultConversationsRepository: ConversationsRepository =
  new SupabaseConversationsRepository();
