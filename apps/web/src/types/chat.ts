import type { PaginationMeta } from "./api";

export type ChatMessageRole = "user" | "assistant" | "system";

export interface ChatTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface ChatCitation {
  sourceIndex: number;
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  fileName: string;
  pageNumber: number | null;
  chunkIndex: number;
  similarity: number;
}

export interface ConversationDto {
  id: string;
  documentId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageDto {
  id: string;
  conversationId: string;
  role: ChatMessageRole;
  content: string;
  citations: ChatCitation[];
  tokenUsage: ChatTokenUsage | null;
  createdAt: string;
}

export interface AskChatQuestionInput {
  message: string;
  conversationId?: string;
  documentId?: string;
  versionId?: string;
  topK?: number;
}

export interface ChatAnswerResult {
  conversationId: string;
  conversation: ConversationDto;
  answer: string;
  userMessage: MessageDto;
  assistantMessage: MessageDto;
  citations: ChatCitation[];
  insufficientContext: boolean;
  retrieval: {
    model: string;
    topK: number;
    chunksRetrieved: number;
  };
  generation: {
    model: string;
    usage: ChatTokenUsage | null;
    finishReason: string | null;
  };
}

export interface ListConversationsResult {
  conversations: ConversationDto[];
  pagination: PaginationMeta;
}

export interface GetConversationResult {
  conversation: ConversationDto;
  messages: MessageDto[];
}

export interface DeleteConversationResult {
  deletedConversationId: string;
}

export interface SearchDocumentChunksInput {
  query: string;
  topK?: number;
  documentId?: string;
  versionId?: string;
}

export interface SearchChunkCitation {
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  fileName: string;
  pageNumber: number | null;
  chunkIndex: number;
}

export interface SearchResultChunk {
  chunkId: string;
  documentId: string;
  documentVersionId: string;
  documentTitle: string;
  fileName: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  embeddingModel: string;
  similarity: number;
  citation: SearchChunkCitation;
}

export interface VectorSearchResponse {
  query: string;
  topK: number;
  model: string;
  dimensions: number;
  documentId: string | null;
  versionId: string | null;
  totalResults: number;
  results: SearchResultChunk[];
}
