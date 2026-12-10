import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "../config/logger.js";
import { createSupabaseUserClient } from "../config/supabase.js";

export type UserScopedDbClient = Pick<SupabaseClient, "from">;
import type { AuthenticatedUser } from "../types/auth.js";
import type {
  DocumentChunkRecord,
  DocumentListItem,
  DocumentRecord,
  DocumentStatus,
  DocumentVersionRecord,
  DocumentVersionSummary,
  DocumentWithVersions,
  TextChunkDraft,
} from "../types/documents.js";
import { AppError } from "../utils/appError.js";

export interface CreateDocumentRecordInput {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storagePath: string;
}

export interface CreateDocumentVersionRecordInput {
  id: string;
  documentId: string;
  versionNumber: number;
  storagePath: string;
  fileHash: string;
  fileSizeBytes: number;
}

export interface DocumentsRepository {
  ensureProfileExists(auth: AuthenticatedUser): Promise<void>;
  createDocument(
    auth: AuthenticatedUser,
    input: CreateDocumentRecordInput,
  ): Promise<DocumentRecord>;
  createDocumentVersion(
    auth: AuthenticatedUser,
    input: CreateDocumentVersionRecordInput,
  ): Promise<DocumentVersionRecord>;
  setCurrentVersion(
    auth: AuthenticatedUser,
    input: { documentId: string; versionId: string },
  ): Promise<DocumentRecord>;
  listDocuments(
    auth: AuthenticatedUser,
    input: { page: number; limit: number },
  ): Promise<{ documents: DocumentListItem[]; total: number }>;
  findDocumentWithVersions(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<DocumentWithVersions | null>;
  updateExtractionStatus(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      status: DocumentStatus;
      pageCount?: number | null;
      errorMessage?: string | null;
    },
  ): Promise<void>;
  markDocumentFailed(auth: AuthenticatedUser, documentId: string): Promise<void>;
  deleteDocument(auth: AuthenticatedUser, documentId: string): Promise<void>;
  replaceVersionChunks(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      chunks: TextChunkDraft[];
    },
  ): Promise<number>;
  listVersionChunks(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      page: number;
      limit: number;
    },
  ): Promise<{ chunks: DocumentChunkRecord[]; total: number }>;
}

interface DocumentRow {
  id: string;
  user_id: string;
  title: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  storage_path: string;
  status: DocumentStatus;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentListRow {
  id: string;
  title: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  status: DocumentStatus;
  current_version_id: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentVersionRow {
  id: string;
  document_id: string;
  user_id: string;
  version_number: number;
  storage_path: string;
  file_hash: string | null;
  file_size_bytes: number;
  page_count: number | null;
  status: DocumentStatus;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

interface DocumentVersionSummaryRow {
  id: string;
  version_number: number;
  file_size_bytes: number;
  page_count: number | null;
  status: DocumentStatus;
  created_at: string;
}

interface DocumentChunkRow {
  id: string;
  document_id: string;
  document_version_id: string;
  user_id?: string;
  chunk_index: number;
  page_number: number | null;
  content: string;
  token_count: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

function mapChunkRow(row: DocumentChunkRow): DocumentChunkRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    documentVersionId: row.document_version_id,
    chunkIndex: row.chunk_index,
    pageNumber: row.page_number,
    content: row.content,
    tokenCount: row.token_count,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
  };
}

function mapDocumentRow(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSizeBytes: Number(row.file_size_bytes),
    storagePath: row.storage_path,
    status: row.status,
    currentVersionId: row.current_version_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocumentVersionRow(row: DocumentVersionRow): DocumentVersionRecord {
  return {
    id: row.id,
    documentId: row.document_id,
    userId: row.user_id,
    versionNumber: row.version_number,
    storagePath: row.storage_path,
    fileHash: row.file_hash,
    fileSizeBytes: Number(row.file_size_bytes),
    pageCount: row.page_count,
    status: row.status,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersionSummary(
  row: DocumentVersionSummaryRow,
): DocumentVersionSummary {
  return {
    id: row.id,
    versionNumber: row.version_number,
    fileSizeBytes: Number(row.file_size_bytes),
    pageCount: row.page_count,
    status: row.status,
    createdAt: row.created_at,
  };
}

export class SupabaseDocumentsRepository implements DocumentsRepository {
  private readonly getUserClient: (accessToken: string) => UserScopedDbClient;

  constructor(
    getUserClient: (accessToken: string) => UserScopedDbClient = createSupabaseUserClient,
  ) {
    this.getUserClient = getUserClient;
  }

  async ensureProfileExists(auth: AuthenticatedUser): Promise<void> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("profiles")
      .select("id")
      .eq("id", auth.userId)
      .maybeSingle<{ id: string }>();

    if (error) {
      throw new AppError(
        500,
        "PROFILE_CHECK_FAILED",
        "Failed to verify user profile before saving document",
        error.message,
      );
    }

    if (data) {
      return;
    }

    const { error: insertError } = await supabase.from("profiles").insert({
      id: auth.userId,
      email: auth.email || null,
      full_name: auth.fullName,
    });

    // Ignore duplicate key race condition if trigger/concurrent request created it.
    if (insertError && insertError.code !== "23505") {
      throw new AppError(
        500,
        "PROFILE_PROVISION_FAILED",
        "Failed to provision user profile for document upload",
        insertError.message,
      );
    }
  }

  async createDocument(
    auth: AuthenticatedUser,
    input: CreateDocumentRecordInput,
  ): Promise<DocumentRecord> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("documents")
      .insert({
        id: input.id,
        user_id: auth.userId,
        title: input.title,
        file_name: input.fileName,
        mime_type: input.mimeType,
        file_size_bytes: input.fileSizeBytes,
        storage_path: input.storagePath,
        status: "pending",
        current_version_id: null,
      })
      .select(
        "id, user_id, title, file_name, mime_type, file_size_bytes, storage_path, status, current_version_id, created_at, updated_at",
      )
      .single<DocumentRow>();

    if (error || !data) {
      throw new AppError(
        500,
        "DOCUMENT_CREATE_FAILED",
        "Failed to save document metadata",
        error?.message,
      );
    }

    return mapDocumentRow(data);
  }

  async createDocumentVersion(
    auth: AuthenticatedUser,
    input: CreateDocumentVersionRecordInput,
  ): Promise<DocumentVersionRecord> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("document_versions")
      .insert({
        id: input.id,
        document_id: input.documentId,
        user_id: auth.userId,
        version_number: input.versionNumber,
        storage_path: input.storagePath,
        file_hash: input.fileHash,
        file_size_bytes: input.fileSizeBytes,
        status: "pending",
      })
      .select(
        "id, document_id, user_id, version_number, storage_path, file_hash, file_size_bytes, page_count, status, error_message, created_at, updated_at",
      )
      .single<DocumentVersionRow>();

    if (error || !data) {
      throw new AppError(
        500,
        "DOCUMENT_VERSION_CREATE_FAILED",
        "Failed to save document version metadata",
        error?.message,
      );
    }

    return mapDocumentVersionRow(data);
  }

  async setCurrentVersion(
    auth: AuthenticatedUser,
    input: { documentId: string; versionId: string },
  ): Promise<DocumentRecord> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data, error } = await supabase
      .from("documents")
      .update({ current_version_id: input.versionId })
      .eq("id", input.documentId)
      .eq("user_id", auth.userId)
      .select(
        "id, user_id, title, file_name, mime_type, file_size_bytes, storage_path, status, current_version_id, created_at, updated_at",
      )
      .single<DocumentRow>();

    if (error || !data) {
      throw new AppError(
        500,
        "DOCUMENT_UPDATE_FAILED",
        "Failed to link current document version",
        error?.message,
      );
    }

    return mapDocumentRow(data);
  }

  async listDocuments(
    auth: AuthenticatedUser,
    input: { page: number; limit: number },
  ): Promise<{ documents: DocumentListItem[]; total: number }> {
    const supabase = this.getUserClient(auth.accessToken);
    const from = (input.page - 1) * input.limit;
    const to = from + input.limit - 1;

    const { data, count, error } = await supabase
      .from("documents")
      .select(
        "id, title, file_name, mime_type, file_size_bytes, status, current_version_id, created_at, updated_at",
        { count: "exact" },
      )
      .eq("user_id", auth.userId)
      .order("created_at", { ascending: false })
      .range(from, to)
      .returns<DocumentListRow[]>();

    if (error) {
      // PostgREST returns PGRST103 when requested range starts past total rows.
      if (error.code === "PGRST103") {
        const { count: exactCount, error: countError } = await supabase
          .from("documents")
          .select("id", { count: "exact", head: true })
          .eq("user_id", auth.userId);

        if (countError) {
          throw new AppError(
            500,
            "DOCUMENTS_LIST_FAILED",
            "Failed to list user documents",
            countError.message,
          );
        }

        return { documents: [], total: exactCount ?? 0 };
      }

      throw new AppError(
        500,
        "DOCUMENTS_LIST_FAILED",
        "Failed to list user documents",
        error.message,
      );
    }

    const rows = data ?? [];
    const versionIds = Array.from(
      new Set(
        rows
          .map((row) => row.current_version_id)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const versionMap = new Map<string, DocumentVersionSummary>();
    if (versionIds.length > 0) {
      const { data: versionRows, error: versionError } = await supabase
        .from("document_versions")
        .select(
          "id, version_number, file_size_bytes, page_count, status, created_at",
        )
        .eq("user_id", auth.userId)
        .in("id", versionIds)
        .returns<DocumentVersionSummaryRow[]>();

      if (versionError) {
        throw new AppError(
          500,
          "DOCUMENTS_LIST_FAILED",
          "Failed to load document version details",
          versionError.message,
        );
      }

      for (const versionRow of versionRows ?? []) {
        versionMap.set(versionRow.id, mapVersionSummary(versionRow));
      }
    }

    const documents: DocumentListItem[] = rows.map((row) => ({
      id: row.id,
      title: row.title,
      fileName: row.file_name,
      mimeType: row.mime_type,
      fileSizeBytes: Number(row.file_size_bytes),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      currentVersion: row.current_version_id
        ? (versionMap.get(row.current_version_id) ?? null)
        : null,
    }));

    return {
      documents,
      total: count ?? documents.length,
    };
  }

  async findDocumentWithVersions(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<DocumentWithVersions | null> {
    const supabase = this.getUserClient(auth.accessToken);
    const { data: docRow, error: docError } = await supabase
      .from("documents")
      .select(
        "id, user_id, title, file_name, mime_type, file_size_bytes, storage_path, status, current_version_id, created_at, updated_at",
      )
      .eq("id", documentId)
      .eq("user_id", auth.userId)
      .maybeSingle<DocumentRow>();

    if (docError) {
      throw new AppError(
        500,
        "DOCUMENT_FETCH_FAILED",
        "Failed to load document metadata",
        docError.message,
      );
    }

    if (!docRow) {
      return null;
    }

    const { data: versionRows, error: versionsError } = await supabase
      .from("document_versions")
      .select(
        "id, document_id, user_id, version_number, storage_path, file_hash, file_size_bytes, page_count, status, error_message, created_at, updated_at",
      )
      .eq("document_id", documentId)
      .eq("user_id", auth.userId)
      .order("version_number", { ascending: false })
      .returns<DocumentVersionRow[]>();

    if (versionsError) {
      throw new AppError(
        500,
        "DOCUMENT_VERSIONS_FETCH_FAILED",
        "Failed to load document versions",
        versionsError.message,
      );
    }

    return {
      document: mapDocumentRow(docRow),
      versions: (versionRows ?? []).map(mapDocumentVersionRow),
    };
  }

  async updateExtractionStatus(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      status: DocumentStatus;
      pageCount?: number | null;
      errorMessage?: string | null;
    },
  ): Promise<void> {
    const supabase = this.getUserClient(auth.accessToken);

    const versionUpdate: {
      status: DocumentStatus;
      page_count?: number | null;
      error_message?: string | null;
    } = {
      status: input.status,
      ...(input.pageCount !== undefined ? { page_count: input.pageCount } : {}),
      ...(input.errorMessage !== undefined
        ? { error_message: input.errorMessage }
        : {}),
    };

    const { error: versionError } = await supabase
      .from("document_versions")
      .update(versionUpdate)
      .eq("id", input.versionId)
      .eq("document_id", input.documentId)
      .eq("user_id", auth.userId);

    if (versionError) {
      throw new AppError(
        500,
        "DOCUMENT_STATUS_UPDATE_FAILED",
        "Failed to update document version extraction status",
        versionError.message,
      );
    }

    const { error: docError } = await supabase
      .from("documents")
      .update({ status: input.status })
      .eq("id", input.documentId)
      .eq("user_id", auth.userId);

    if (docError) {
      throw new AppError(
        500,
        "DOCUMENT_STATUS_UPDATE_FAILED",
        "Failed to update document extraction status",
        docError.message,
      );
    }
  }

  async markDocumentFailed(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<void> {
    const supabase = this.getUserClient(auth.accessToken);
    await supabase
      .from("documents")
      .update({ status: "failed" })
      .eq("id", documentId)
      .eq("user_id", auth.userId);
  }

  async deleteDocument(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<void> {
    const supabase = this.getUserClient(auth.accessToken);
    const { error } = await supabase
      .from("documents")
      .delete()
      .eq("id", documentId)
      .eq("user_id", auth.userId);

    if (error) {
      throw new AppError(
        500,
        "DOCUMENT_DELETE_FAILED",
        "Failed to delete document record",
        error.message,
      );
    }
  }

  async replaceVersionChunks(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      chunks: TextChunkDraft[];
    },
  ): Promise<number> {
    const supabase = this.getUserClient(auth.accessToken);
    const BATCH_SIZE = 100;

    // Snapshot existing chunks for this version so a failed re-chunk can roll back
    // at the application level (PostgREST calls are separate HTTP statements, not a SQL transaction).
    const { data: existingRows, error: snapshotError } = await supabase
      .from("document_chunks")
      .select(
        "id, document_id, document_version_id, user_id, chunk_index, page_number, content, token_count, metadata, created_at",
      )
      .eq("document_id", input.documentId)
      .eq("document_version_id", input.versionId)
      .eq("user_id", auth.userId)
      .order("chunk_index", { ascending: true })
      .returns<DocumentChunkRow[]>();

    if (snapshotError) {
      logger.error(
        {
          documentId: input.documentId,
          versionId: input.versionId,
          userId: auth.userId,
          dbError: snapshotError.message,
        },
        "Failed to snapshot existing document chunks",
      );
      throw new AppError(
        500,
        "DOCUMENT_CHUNKS_SAVE_FAILED",
        "Failed to inspect existing document chunks",
      );
    }

    const { error: deleteError } = await supabase
      .from("document_chunks")
      .delete()
      .eq("document_id", input.documentId)
      .eq("document_version_id", input.versionId)
      .eq("user_id", auth.userId);

    if (deleteError) {
      logger.error(
        {
          documentId: input.documentId,
          versionId: input.versionId,
          userId: auth.userId,
          dbError: deleteError.message,
        },
        "Failed to clear previous document chunks",
      );
      throw new AppError(
        500,
        "DOCUMENT_CHUNKS_SAVE_FAILED",
        "Failed to clear previous document chunks",
      );
    }

    if (input.chunks.length === 0) {
      return 0;
    }

    const rowsToInsert = input.chunks.map((chunk) => ({
      document_id: input.documentId,
      document_version_id: input.versionId,
      user_id: auth.userId,
      chunk_index: chunk.chunkIndex,
      page_number: chunk.pageNumber,
      content: chunk.content,
      token_count: chunk.tokenCount,
      metadata: chunk.metadata,
    }));

    try {
      for (let i = 0; i < rowsToInsert.length; i += BATCH_SIZE) {
        const batch = rowsToInsert.slice(i, i + BATCH_SIZE);
        const { error: insertError } = await supabase
          .from("document_chunks")
          .insert(batch);

        if (insertError) {
          logger.error(
            {
              documentId: input.documentId,
              versionId: input.versionId,
              userId: auth.userId,
              batchStart: i,
              dbError: insertError.message,
            },
            "Failed to persist document chunks batch",
          );
          throw new AppError(
            500,
            "DOCUMENT_CHUNKS_SAVE_FAILED",
            "Failed to persist document chunks",
          );
        }
      }
      return rowsToInsert.length;
    } catch (insertFailure) {
      const { error: rollbackDeleteError } = await supabase
        .from("document_chunks")
        .delete()
        .eq("document_id", input.documentId)
        .eq("document_version_id", input.versionId)
        .eq("user_id", auth.userId);

      if (rollbackDeleteError) {
        logger.error(
          {
            documentId: input.documentId,
            versionId: input.versionId,
            userId: auth.userId,
            dbError: rollbackDeleteError.message,
          },
          "Failed to clear partial chunks during rollback",
        );
        throw new AppError(
          500,
          "DOCUMENT_CHUNKS_ROLLBACK_FAILED",
          "Failed to save document chunks and failed to roll back partial inserts",
        );
      }

      const prior = existingRows ?? [];
      for (let i = 0; i < prior.length; i += BATCH_SIZE) {
        const restoreBatch = prior.slice(i, i + BATCH_SIZE).map((row) => ({
          id: row.id,
          document_id: row.document_id,
          document_version_id: row.document_version_id,
          user_id: auth.userId,
          chunk_index: row.chunk_index,
          page_number: row.page_number,
          content: row.content,
          token_count: row.token_count,
          metadata: row.metadata,
          created_at: row.created_at,
        }));
        const { error: restoreError } = await supabase
          .from("document_chunks")
          .insert(restoreBatch);

        if (restoreError) {
          logger.error(
            {
              documentId: input.documentId,
              versionId: input.versionId,
              userId: auth.userId,
              batchStart: i,
              dbError: restoreError.message,
            },
            "Failed to restore previous document chunks during rollback",
          );
          throw new AppError(
            500,
            "DOCUMENT_CHUNKS_ROLLBACK_FAILED",
            "Failed to save document chunks and failed to restore previous chunks",
          );
        }
      }

      throw insertFailure;
    }
  }

  async listVersionChunks(
    auth: AuthenticatedUser,
    input: {
      documentId: string;
      versionId: string;
      page: number;
      limit: number;
    },
  ): Promise<{ chunks: DocumentChunkRecord[]; total: number }> {
    const supabase = this.getUserClient(auth.accessToken);
    const from = (input.page - 1) * input.limit;
    const to = from + input.limit - 1;

    const { data, count, error } = await supabase
      .from("document_chunks")
      .select(
        "id, document_id, document_version_id, chunk_index, page_number, content, token_count, metadata, created_at",
        { count: "exact" },
      )
      .eq("document_id", input.documentId)
      .eq("document_version_id", input.versionId)
      .eq("user_id", auth.userId)
      .order("chunk_index", { ascending: true })
      .range(from, to)
      .returns<DocumentChunkRow[]>();

    if (error) {
      if (error.code === "PGRST103") {
        const { count: exactCount, error: countError } = await supabase
          .from("document_chunks")
          .select("id", { count: "exact", head: true })
          .eq("document_id", input.documentId)
          .eq("document_version_id", input.versionId)
          .eq("user_id", auth.userId);

        if (countError) {
          logger.error(
            {
              documentId: input.documentId,
              versionId: input.versionId,
              userId: auth.userId,
              dbError: countError.message,
            },
            "Failed to count document chunks",
          );
          throw new AppError(
            500,
            "DOCUMENT_CHUNKS_LIST_FAILED",
            "Failed to list document chunks",
          );
        }

        return { chunks: [], total: exactCount ?? 0 };
      }

      logger.error(
        {
          documentId: input.documentId,
          versionId: input.versionId,
          userId: auth.userId,
          dbError: error.message,
        },
        "Failed to list document chunks",
      );
      throw new AppError(
        500,
        "DOCUMENT_CHUNKS_LIST_FAILED",
        "Failed to list document chunks",
      );
    }

    const chunks = (data ?? []).map(mapChunkRow);
    return {
      chunks,
      total: count ?? chunks.length,
    };
  }
}

export const defaultDocumentsRepository: DocumentsRepository =
  new SupabaseDocumentsRepository();
