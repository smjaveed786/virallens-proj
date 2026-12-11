import type {
  DeleteDocumentResult,
  DocumentChunkRecord,
  DocumentDownloadResult,
  DocumentEmbeddingResult,
  DocumentExtractionResult,
  DocumentListItem,
  DocumentRecord,
  DocumentVersionRecord,
  DocumentVersionSummary,
  ListDocumentChunksResult,
  ListDocumentsResult,
  PaginationMeta,
  PublicDocumentDto,
  PublicDocumentVersionDto,
  UploadDocumentResponseDto,
  UploadDocumentResult,
} from "../types/documents.js";

const INTERNAL_METADATA_KEYS = new Set([
  "userId",
  "user_id",
  "storagePath",
  "storage_path",
  "storageBucket",
  "storage_bucket",
  "fileHash",
  "file_hash",
]);

function sanitizeChunkMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!INTERNAL_METADATA_KEYS.has(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

export function toPaginationMetaDto(
  pagination: PaginationMeta,
): PaginationMeta {
  return {
    page: pagination.page,
    limit: pagination.limit,
    total: pagination.total,
    totalPages: pagination.totalPages,
    hasNextPage: pagination.hasNextPage,
    hasPreviousPage: pagination.hasPreviousPage,
  };
}

export function toPublicDocumentDto(
  document: DocumentRecord,
): PublicDocumentDto {
  return {
    id: document.id,
    title: document.title,
    fileName: document.fileName,
    mimeType: document.mimeType,
    fileSizeBytes: document.fileSizeBytes,
    status: document.status,
    currentVersionId: document.currentVersionId,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

export function toPublicDocumentVersionDto(
  version: DocumentVersionRecord,
): PublicDocumentVersionDto {
  return {
    id: version.id,
    documentId: version.documentId,
    versionNumber: version.versionNumber,
    fileSizeBytes: version.fileSizeBytes,
    pageCount: version.pageCount,
    status: version.status,
    createdAt: version.createdAt,
    updatedAt: version.updatedAt,
  };
}

export function toUploadDocumentResponseDto(
  result: UploadDocumentResult,
): UploadDocumentResponseDto {
  return {
    document: toPublicDocumentDto(result.document),
    version: toPublicDocumentVersionDto(result.version),
  };
}

export function toDocumentVersionSummaryDto(
  version: DocumentVersionSummary,
): DocumentVersionSummary {
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    fileSizeBytes: version.fileSizeBytes,
    pageCount: version.pageCount,
    status: version.status,
    createdAt: version.createdAt,
  };
}

export function toDocumentListItemDto(
  document: DocumentListItem,
): DocumentListItem {
  return {
    id: document.id,
    title: document.title,
    fileName: document.fileName,
    mimeType: document.mimeType,
    fileSizeBytes: document.fileSizeBytes,
    status: document.status,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
    currentVersion: document.currentVersion
      ? toDocumentVersionSummaryDto(document.currentVersion)
      : null,
  };
}

export function toListDocumentsResponseDto(
  result: ListDocumentsResult,
): ListDocumentsResult {
  return {
    documents: result.documents.map(toDocumentListItemDto),
    pagination: toPaginationMetaDto(result.pagination),
  };
}

export function toDocumentDownloadResponseDto(
  result: DocumentDownloadResult,
): DocumentDownloadResult {
  return {
    documentId: result.documentId,
    fileName: result.fileName,
    mimeType: result.mimeType,
    fileSizeBytes: result.fileSizeBytes,
    signedUrl: result.signedUrl,
    expiresInSeconds: result.expiresInSeconds,
    expiresAt: result.expiresAt,
  };
}

export function toDeleteDocumentResponseDto(
  result: DeleteDocumentResult,
): DeleteDocumentResult {
  return {
    deletedDocumentId: result.deletedDocumentId,
    deletedVersionsCount: result.deletedVersionsCount,
    deletedStorageObjectsCount: result.deletedStorageObjectsCount,
  };
}

export function toDocumentExtractionResponseDto(
  result: DocumentExtractionResult,
): DocumentExtractionResult {
  return {
    documentId: result.documentId,
    versionId: result.versionId,
    status: result.status,
    extraction: {
      totalPages: result.extraction.totalPages,
      totalCharacters: result.extraction.totalCharacters,
      pages: result.extraction.pages.map((page) => ({
        pageNumber: page.pageNumber,
        text: page.text,
        characterCount: page.characterCount,
      })),
    },
    chunking: {
      chunkCount: result.chunking.chunkCount,
      chunkSize: result.chunking.chunkSize,
      chunkOverlap: result.chunking.chunkOverlap,
    },
  };
}

export function toDocumentChunkDto(
  chunk: DocumentChunkRecord,
): DocumentChunkRecord {
  return {
    id: chunk.id,
    documentId: chunk.documentId,
    documentVersionId: chunk.documentVersionId,
    chunkIndex: chunk.chunkIndex,
    pageNumber: chunk.pageNumber,
    content: chunk.content,
    tokenCount: chunk.tokenCount,
    metadata: sanitizeChunkMetadata(chunk.metadata),
    createdAt: chunk.createdAt,
  };
}

export function toListDocumentChunksResponseDto(
  result: ListDocumentChunksResult,
): ListDocumentChunksResult {
  return {
    documentId: result.documentId,
    versionId: result.versionId,
    chunks: result.chunks.map(toDocumentChunkDto),
    pagination: toPaginationMetaDto(result.pagination),
  };
}

export function toDocumentEmbeddingResponseDto(
  result: DocumentEmbeddingResult,
): DocumentEmbeddingResult {
  return {
    documentId: result.documentId,
    versionId: result.versionId,
    model: result.model,
    dimensions: result.dimensions,
    totalChunks: result.totalChunks,
    embeddedChunks: result.embeddedChunks,
    skippedChunks: result.skippedChunks,
    failedChunks: result.failedChunks,
    batchesProcessed: result.batchesProcessed,
    regenerated: result.regenerated,
    status: result.status,
  };
}
