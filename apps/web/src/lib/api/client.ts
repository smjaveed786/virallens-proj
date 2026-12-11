import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getApiBaseUrl } from "@/lib/supabase/env";
import type {
  ApiErrorResponse,
  ApiResponse,
  AuthenticatedUserSummary,
  HealthStatus,
  ProfileResult,
} from "@/types/api";
import type {
  AskChatQuestionInput,
  ChatAnswerResult,
  DeleteConversationResult,
  GetConversationResult,
  ListConversationsResult,
  SearchDocumentChunksInput,
  VectorSearchResponse,
} from "@/types/chat";
import type {
  DeleteDocumentResult,
  DocumentDownloadResult,
  DocumentEmbeddingResult,
  DocumentExtractionResult,
  EmbedDocumentInput,
  ExtractDocumentInput,
  ListDocumentChunksResult,
  ListDocumentsResult,
  UploadDocumentResult,
} from "@/types/documents";

/**
 * Typed error raised by the ViralLens API client when a backend request fails.
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isRateLimited(): boolean {
    return this.status === 429;
  }
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  getAccessToken?: () => Promise<string | null>;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  requiresAuth?: boolean;
  signal?: AbortSignal;
}

function getDefaultStatusError(status: number): {
  code: string;
  message: string;
} {
  switch (status) {
    case 401:
      return {
        code: "UNAUTHORIZED",
        message: "Your session has expired. Please sign in again.",
      };
    case 429:
      return {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Too many requests. Please wait a moment and try again.",
      };
    case 502:
      return {
        code: "BAD_GATEWAY",
        message: "The AI or storage provider returned an unexpected response.",
      };
    case 504:
      return {
        code: "GATEWAY_TIMEOUT",
        message: "The request timed out while waiting for processing.",
      };
    default:
      return {
        code: "REQUEST_FAILED",
        message: `Request failed with status ${status}.`,
      };
  }
}

function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.success === false &&
    typeof candidate.error === "object" &&
    candidate.error !== null &&
    typeof (candidate.error as Record<string, unknown>).code === "string" &&
    typeof (candidate.error as Record<string, unknown>).message === "string"
  );
}

/**
 * Parses an HTTP response matching the ViralLens `{ success, data | error }` envelope
 * and throws a typed `ApiError` on failure.
 */
export async function parseApiResponse<T>(response: Response): Promise<T> {
  const rawText = await response.text();
  let parsed: unknown = null;

  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText) as ApiResponse<T>;
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    if (isApiErrorResponse(parsed)) {
      throw new ApiError(
        response.status,
        parsed.error.code,
        parsed.error.message,
        parsed.error.details,
      );
    }
    const fallback = getDefaultStatusError(response.status);
    throw new ApiError(response.status, fallback.code, fallback.message);
  }

  if (
    typeof parsed === "object" &&
    parsed !== null &&
    (parsed as { success?: unknown }).success === true &&
    "data" in parsed
  ) {
    return (parsed as { data: T }).data;
  }

  throw new ApiError(
    502,
    "INVALID_API_RESPONSE",
    "Received an unexpected response format from the API server.",
  );
}

async function getBrowserAccessToken(): Promise<string | null> {
  const supabase = createSupabaseBrowserClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (!error && session?.access_token) {
    return session.access_token;
  }

  const { data: refreshed, error: refreshError } =
    await supabase.auth.refreshSession();
  if (refreshError || !refreshed.session?.access_token) {
    return null;
  }

  return refreshed.session.access_token;
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: ApiRequestOptions["query"],
): string {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = new URL(`${normalizedBase}${normalizedPath}`);

  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }

  return url.toString();
}

/**
 * Creates a centralized, authenticated HTTP client for the ViralLens Express API.
 */
export function createApiClient(options: ApiClientOptions = {}) {
  const configuredBaseUrl = options.baseUrl;
  const fetchFn = options.fetchFn ?? fetch;
  const getAccessToken = options.getAccessToken ?? getBrowserAccessToken;

  async function request<T>(
    path: string,
    requestOptions: ApiRequestOptions = {},
  ): Promise<T> {
    const baseUrl = configuredBaseUrl ?? getApiBaseUrl();
    const {
      method = "GET",
      body,
      query,
      requiresAuth = true,
      signal,
    } = requestOptions;

    const headers = new Headers();

    if (requiresAuth) {
      const token = await getAccessToken();
      if (!token) {
        throw new ApiError(
          401,
          "UNAUTHORIZED",
          "Authentication required. Please sign in to continue.",
        );
      }
      headers.set("Authorization", `Bearer ${token}`);
    }

    let requestBody: BodyInit | undefined;
    if (body instanceof FormData) {
      // Let the runtime set the multipart/form-data Content-Type boundary automatically.
      requestBody = body;
    } else if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      requestBody = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetchFn(buildUrl(baseUrl, path, query), {
        method,
        headers,
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ApiError(499, "REQUEST_ABORTED", "Request was cancelled.");
      }
      throw new ApiError(
        0,
        "NETWORK_ERROR",
        "Unable to connect to the ViralLens API server.",
      );
    }

    return parseApiResponse<T>(response);
  }

  return {
    request,

    getHealth(signal?: AbortSignal): Promise<HealthStatus> {
      return request<HealthStatus>("/api/health", {
        requiresAuth: false,
        signal,
      });
    },

    getMe(signal?: AbortSignal): Promise<AuthenticatedUserSummary> {
      return request<AuthenticatedUserSummary>("/api/auth/me", { signal });
    },

    getProfile(signal?: AbortSignal): Promise<ProfileResult> {
      return request<ProfileResult>("/api/profile", { signal });
    },

    updateProfile(
      fullName: string,
      signal?: AbortSignal,
    ): Promise<ProfileResult> {
      return request<ProfileResult>("/api/profile", {
        method: "PATCH",
        body: { fullName },
        signal,
      });
    },

    uploadDocument(
      file: File,
      title?: string,
      signal?: AbortSignal,
    ): Promise<UploadDocumentResult> {
      const formData = new FormData();
      formData.append("file", file);
      if (title !== undefined && title.trim().length > 0) {
        formData.append("title", title.trim());
      }
      return request<UploadDocumentResult>("/api/documents", {
        method: "POST",
        body: formData,
        signal,
      });
    },

    listDocuments(
      params: { page?: number; limit?: number } = {},
      signal?: AbortSignal,
    ): Promise<ListDocumentsResult> {
      return request<ListDocumentsResult>("/api/documents", {
        query: params,
        signal,
      });
    },

    extractDocument(
      documentId: string,
      input: ExtractDocumentInput = {},
      signal?: AbortSignal,
    ): Promise<DocumentExtractionResult> {
      return request<DocumentExtractionResult>(
        `/api/documents/${encodeURIComponent(documentId)}/extract`,
        {
          method: "POST",
          body: input,
          signal,
        },
      );
    },

    embedDocument(
      documentId: string,
      input: EmbedDocumentInput = {},
      signal?: AbortSignal,
    ): Promise<DocumentEmbeddingResult> {
      return request<DocumentEmbeddingResult>(
        `/api/documents/${encodeURIComponent(documentId)}/embed`,
        {
          method: "POST",
          body: input,
          signal,
        },
      );
    },

    listDocumentChunks(
      documentId: string,
      params: { page?: number; limit?: number; versionId?: string } = {},
      signal?: AbortSignal,
    ): Promise<ListDocumentChunksResult> {
      return request<ListDocumentChunksResult>(
        `/api/documents/${encodeURIComponent(documentId)}/chunks`,
        {
          query: params,
          signal,
        },
      );
    },

    getDocumentDownloadUrl(
      documentId: string,
      signal?: AbortSignal,
    ): Promise<DocumentDownloadResult> {
      return request<DocumentDownloadResult>(
        `/api/documents/${encodeURIComponent(documentId)}/download`,
        { signal },
      );
    },

    deleteDocument(
      documentId: string,
      signal?: AbortSignal,
    ): Promise<DeleteDocumentResult> {
      return request<DeleteDocumentResult>(
        `/api/documents/${encodeURIComponent(documentId)}`,
        {
          method: "DELETE",
          signal,
        },
      );
    },

    searchDocuments(
      input: SearchDocumentChunksInput,
      signal?: AbortSignal,
    ): Promise<VectorSearchResponse> {
      return request<VectorSearchResponse>("/api/search", {
        method: "POST",
        body: input,
        signal,
      });
    },

    askQuestion(
      input: AskChatQuestionInput,
      signal?: AbortSignal,
    ): Promise<ChatAnswerResult> {
      return request<ChatAnswerResult>("/api/chat", {
        method: "POST",
        body: input,
        signal,
      });
    },

    listConversations(
      params: { page?: number; limit?: number } = {},
      signal?: AbortSignal,
    ): Promise<ListConversationsResult> {
      return request<ListConversationsResult>("/api/conversations", {
        query: params,
        signal,
      });
    },

    getConversation(
      conversationId: string,
      params: { limit?: number } = {},
      signal?: AbortSignal,
    ): Promise<GetConversationResult> {
      return request<GetConversationResult>(
        `/api/conversations/${encodeURIComponent(conversationId)}`,
        {
          query: params,
          signal,
        },
      );
    },

    deleteConversation(
      conversationId: string,
      signal?: AbortSignal,
    ): Promise<DeleteConversationResult> {
      return request<DeleteConversationResult>(
        `/api/conversations/${encodeURIComponent(conversationId)}`,
        {
          method: "DELETE",
          signal,
        },
      );
    },
  };
}

export const apiClient = createApiClient();
