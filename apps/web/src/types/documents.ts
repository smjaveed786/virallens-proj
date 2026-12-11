import type { PaginationMeta } from "./api";

export type DocumentStatus = "pending" | "processing" | "ready" | "failed";

export interface PublicDocumentDto {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  status: DocumentStatus;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicDocumentVersionDto {
  id: string;
  documentId: string;
  versionNumber: number;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionSummary {
  id: string;
  versionNumber: number;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  createdAt: string;
}

export interface DocumentListItem {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
  currentVersion: DocumentVersionSummary | null;
}

export interface UploadDocumentResult {
  document: PublicDocumentDto;
  version: PublicDocumentVersionDto;
}

export interface ListDocumentsResult {
  documents: DocumentListItem[];
  pagination: PaginationMeta;
}

export interface DocumentDownloadResult {
  documentId: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  signedUrl: string;
  expiresInSeconds: number;
  expiresAt: string;
}

export interface DeleteDocumentResult {
  deletedDocumentId: string;
  deletedVersionsCount: number;
  deletedStorageObjectsCount: number;
}

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  characterCount: number;
}

export interface PdfExtractionResult {
  totalPages: number;
  totalCharacters: number;
  pages: ExtractedPdfPage[];
}

export interface DocumentChunkRecord {
  id: string;
  documentId: string;
  documentVersionId: string;
  chunkIndex: number;
  pageNumber: number | null;
  content: string;
  tokenCount: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface DocumentChunkingSummary {
  chunkCount: number;
  chunkSize: number;
  chunkOverlap: number;
}

export interface ExtractDocumentInput {
  versionId?: string;
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface DocumentExtractionResult {
  documentId: string;
  versionId: string;
  status: DocumentStatus;
  extraction: PdfExtractionResult;
  chunking: DocumentChunkingSummary;
}

export interface ListDocumentChunksResult {
  documentId: string;
  versionId: string | null;
  chunks: DocumentChunkRecord[];
  pagination: PaginationMeta;
}

export interface EmbedDocumentInput {
  versionId?: string;
  regenerate?: boolean;
  batchSize?: number;
}

export interface DocumentEmbeddingResult {
  documentId: string;
  versionId: string;
  model: string;
  dimensions: number;
  totalChunks: number;
  embeddedChunks: number;
  skippedChunks: number;
  failedChunks: number;
  batchesProcessed: number;
  regenerated: boolean;
  status: "completed";
}
