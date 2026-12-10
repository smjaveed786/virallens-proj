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
