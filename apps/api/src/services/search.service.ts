import { logger } from "../config/logger.js";
import {
  defaultDocumentsRepository,
  type DocumentsRepository,
} from "../repositories/documents.repository.js";
import {
  defaultSearchRepository,
  type VectorSearchRepository,
} from "../repositories/search.repository.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type {
  SearchDocumentChunksInput,
  VectorSearchResponse,
} from "../types/search.js";
import { AppError } from "../utils/appError.js";
import {
  defaultEmbeddingService,
  type EmbeddingService,
} from "./embedding.service.js";

export const DEFAULT_SEARCH_TOP_K = 5;
export const MAX_SEARCH_TOP_K = 20;
export const MIN_SEARCH_QUERY_LENGTH = 1;
export const MAX_SEARCH_QUERY_LENGTH = 2000;

export interface SearchService {
  searchDocuments(
    auth: AuthenticatedUser,
    input: SearchDocumentChunksInput,
  ): Promise<VectorSearchResponse>;
}

export function createSearchService(deps: {
  embeddingService?: EmbeddingService;
  searchRepository?: VectorSearchRepository;
  documentsRepository?: DocumentsRepository;
} = {}): SearchService {
  const embeddingService = deps.embeddingService ?? defaultEmbeddingService;
  const searchRepository = deps.searchRepository ?? defaultSearchRepository;
  const documentsRepository =
    deps.documentsRepository ?? defaultDocumentsRepository;

  return {
    async searchDocuments(
      auth: AuthenticatedUser,
      input: SearchDocumentChunksInput,
    ): Promise<VectorSearchResponse> {
      const normalizedQuery =
        typeof input.query === "string" ? input.query.trim() : "";

      if (
        normalizedQuery.length < MIN_SEARCH_QUERY_LENGTH ||
        normalizedQuery.length > MAX_SEARCH_QUERY_LENGTH
      ) {
        throw new AppError(
          400,
          "INVALID_SEARCH_QUERY",
          `Search query must be between ${MIN_SEARCH_QUERY_LENGTH} and ${MAX_SEARCH_QUERY_LENGTH} characters`,
        );
      }

      const topK = input.topK ?? DEFAULT_SEARCH_TOP_K;
      if (!Number.isInteger(topK) || topK < 1 || topK > MAX_SEARCH_TOP_K) {
        throw new AppError(
          400,
          "INVALID_TOP_K",
          `topK must be an integer between 1 and ${MAX_SEARCH_TOP_K}`,
        );
      }

      if (input.versionId && !input.documentId) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "documentId is required when versionId is specified",
        );
      }

      if (input.documentId) {
        const found = await documentsRepository.findDocumentWithVersions(
          auth,
          input.documentId,
        );
        if (!found || found.document.userId !== auth.userId) {
          throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
        }

        if (
          input.versionId &&
          !found.versions.some(
            (v) => v.id === input.versionId && v.userId === auth.userId,
          )
        ) {
          throw new AppError(
            404,
            "DOCUMENT_VERSION_NOT_FOUND",
            "Document version not found",
          );
        }
      }

      const queryEmbedding = await embeddingService.embedQuery(normalizedQuery, {
        model: embeddingService.model,
      });

      if (
        queryEmbedding.length !== embeddingService.dimensions ||
        !queryEmbedding.every((v) => typeof v === "number" && Number.isFinite(v))
      ) {
        throw new AppError(
          502,
          "INVALID_EMBEDDING_VECTOR",
          "Query embedding vector failed dimension or finiteness validation",
        );
      }

      const results = await searchRepository.matchDocumentChunks(auth, {
        queryEmbedding,
        topK,
        embeddingModel: embeddingService.model,
        ...(input.documentId ? { documentId: input.documentId } : {}),
        ...(input.versionId ? { versionId: input.versionId } : {}),
      });

      logger.info(
        {
          userId: auth.userId,
          documentId: input.documentId ?? null,
          versionId: input.versionId ?? null,
          topK,
          queryLength: normalizedQuery.length,
          resultCount: results.length,
          model: embeddingService.model,
        },
        "Vector similarity search completed",
      );

      return {
        query: normalizedQuery,
        topK,
        model: embeddingService.model,
        dimensions: embeddingService.dimensions,
        documentId: input.documentId ?? null,
        versionId: input.versionId ?? null,
        totalResults: results.length,
        results,
      };
    },
  };
}

export const defaultSearchService = createSearchService();
