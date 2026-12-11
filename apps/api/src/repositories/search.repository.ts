import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "../config/logger.js";
import { createSupabaseUserClient } from "../config/supabase.js";
import { REQUIRED_EMBEDDING_DIMENSIONS } from "../services/embedding.service.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type { SearchResultChunk } from "../types/search.js";
import { AppError } from "../utils/appError.js";
import { formatPgVectorLiteral } from "../utils/vectorFormat.js";

export type UserScopedRpcClient = Pick<SupabaseClient, "rpc">;

export interface MatchDocumentChunksInput {
  queryEmbedding: number[];
  topK: number;
  embeddingModel: string;
  documentId?: string;
  versionId?: string;
}

export interface VectorSearchRepository {
  matchDocumentChunks(
    auth: AuthenticatedUser,
    input: MatchDocumentChunksInput,
  ): Promise<SearchResultChunk[]>;
}

interface MatchDocumentChunksRow {
  chunk_id: string;
  document_id: string;
  document_version_id: string;
  document_title: string;
  file_name: string;
  chunk_index: number;
  page_number: number | null;
  content: string;
  embedding_model: string;
  similarity: number;
}

function mapMatchRow(row: MatchDocumentChunksRow): SearchResultChunk {
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    documentVersionId: row.document_version_id,
    documentTitle: row.document_title,
    fileName: row.file_name,
    chunkIndex: row.chunk_index,
    pageNumber: row.page_number,
    content: row.content,
    embeddingModel: row.embedding_model,
    similarity: Number(row.similarity),
    citation: {
      documentId: row.document_id,
      documentVersionId: row.document_version_id,
      documentTitle: row.document_title,
      fileName: row.file_name,
      pageNumber: row.page_number,
      chunkIndex: row.chunk_index,
    },
  };
}

export class SupabaseSearchRepository implements VectorSearchRepository {
  constructor(
    private readonly getUserClient: (
      accessToken: string,
    ) => UserScopedRpcClient = createSupabaseUserClient,
  ) {}

  async matchDocumentChunks(
    auth: AuthenticatedUser,
    input: MatchDocumentChunksInput,
  ): Promise<SearchResultChunk[]> {
    const vectorLiteral = formatPgVectorLiteral(
      input.queryEmbedding,
      REQUIRED_EMBEDDING_DIMENSIONS,
    );
    const supabase = this.getUserClient(auth.accessToken);

    const { data, error } = await supabase.rpc("match_document_chunks", {
      p_query_embedding: vectorLiteral,
      p_match_count: input.topK,
      p_document_id: input.documentId ?? null,
      p_version_id: input.versionId ?? null,
      p_embedding_model: input.embeddingModel,
    });

    if (error) {
      logger.error(
        {
          userId: auth.userId,
          documentId: input.documentId ?? null,
          versionId: input.versionId ?? null,
          topK: input.topK,
          embeddingModel: input.embeddingModel,
          dbError: error.message,
        },
        "Failed to execute pgvector similarity search RPC",
      );
      throw new AppError(
        500,
        "VECTOR_SEARCH_FAILED",
        "Failed to search document chunks",
      );
    }

    const rows = Array.isArray(data)
      ? (data as MatchDocumentChunksRow[])
      : [];

    return rows
      .map(mapMatchRow)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, input.topK);
  }
}

export const defaultSearchRepository: VectorSearchRepository =
  new SupabaseSearchRepository();
