import type { AuthenticatedUser } from "./auth.js";

export type DocumentStatus = "pending" | "processing" | "ready" | "failed";

export interface DocumentRecord {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  storagePath: string;
  status: DocumentStatus;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentVersionRecord {
  id: string;
  documentId: string;
  userId: string;
  versionNumber: number;
  storagePath: string;
  fileHash: string | null;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  errorMessage: string | null;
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

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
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

export interface TextChunkDraft {
  chunkIndex: number;
  pageNumber: number;
  content: string;
  characterCount: number;
  tokenCount: number;
  metadata: {
    charStart: number;
    charEnd: number;
    chunkSize: number;
    chunkOverlap: number;
  };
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

export interface DocumentChunkEmbeddingTarget {
  id: string;
  documentId: string;
  documentVersionId: string;
  chunkIndex: number;
  content: string;
  embeddingModel: string | null;
  embeddedAt: string | null;
  hasEmbedding: boolean;
}

export interface ChunkEmbeddingUpdate {
  chunkId: string;
  embedding: number[];
  embeddingModel: string;
  embeddedAt: string;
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

export interface DocumentWithVersions {
  document: DocumentRecord;
  versions: DocumentVersionRecord[];
}

export interface UploadDocumentInput {
  auth: AuthenticatedUser;
  title?: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  buffer: Buffer;
}

export interface UploadDocumentResult {
  document: DocumentRecord;
  version: DocumentVersionRecord;
}

export type PublicDocumentDto = Omit<DocumentRecord, "userId" | "storagePath">;

export type PublicDocumentVersionDto = Omit<
  DocumentVersionRecord,
  "userId" | "storagePath" | "fileHash" | "errorMessage"
>;

export interface UploadDocumentResponseDto {
  document: PublicDocumentDto;
  version: PublicDocumentVersionDto;
}
