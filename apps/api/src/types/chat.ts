export type ChatMessageRole = "user" | "assistant" | "system";

export interface ChatContentTurn {
  role: "user" | "model";
  text: string;
}

export interface ChatTokenUsage {
  promptTokenCount: number | null;
  candidatesTokenCount: number | null;
  totalTokenCount: number | null;
}

export interface GenerateChatInput {
  systemInstruction: string;
  contents: ChatContentTurn[];
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GenerateChatResult {
  text: string;
  model: string;
  usage: ChatTokenUsage | null;
  finishReason: string | null;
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

export interface ConversationRecord {
  id: string;
  userId: string;
  documentId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  userId: string;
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
  conversation: ConversationRecord;
  answer: string;
  userMessage: MessageRecord;
  assistantMessage: MessageRecord;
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

