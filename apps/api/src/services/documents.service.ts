import { randomUUID } from "node:crypto";
import { logger } from "../config/logger.js";
import {
  defaultDocumentsRepository,
  type DocumentsRepository,
} from "../repositories/documents.repository.js";
import type {
  UploadDocumentInput,
  UploadDocumentResult,
} from "../types/documents.js";
import { validatePdfUpload } from "../utils/pdfValidation.js";
import {
  defaultStorageService,
  type StorageService,
} from "./storage.service.js";

export interface DocumentsService {
  uploadPdfDocument(input: UploadDocumentInput): Promise<UploadDocumentResult>;
}

export function createDocumentsService(deps: {
  storageService?: StorageService;
  repository?: DocumentsRepository;
} = {}): DocumentsService {
  const storageService = deps.storageService ?? defaultStorageService;
  const repository = deps.repository ?? defaultDocumentsRepository;

  return {
    async uploadPdfDocument(
      input: UploadDocumentInput,
    ): Promise<UploadDocumentResult> {
      const validated = validatePdfUpload({
        originalName: input.originalName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        buffer: input.buffer,
        ...(input.title !== undefined ? { title: input.title } : {}),
      });

      const documentId = randomUUID();
      const versionId = randomUUID();
      const storagePath = `${input.auth.userId}/${documentId}/${versionId}.pdf`;

      await storageService.uploadPdf({
        storagePath,
        buffer: input.buffer,
        contentType: validated.mimeType,
      });

      let documentCreated = false;

      try {
        await repository.ensureProfileExists(input.auth);

        await repository.createDocument(input.auth, {
          id: documentId,
          title: validated.title,
          fileName: validated.sanitizedFileName,
          mimeType: validated.mimeType,
          fileSizeBytes: validated.fileSizeBytes,
          storagePath,
        });
        documentCreated = true;

        const version = await repository.createDocumentVersion(input.auth, {
          id: versionId,
          documentId,
          versionNumber: 1,
          storagePath,
          fileHash: validated.fileHash,
          fileSizeBytes: validated.fileSizeBytes,
        });

        const document = await repository.setCurrentVersion(input.auth, {
          documentId,
          versionId,
        });

        return { document, version };
      } catch (error) {
        if (documentCreated) {
          try {
            await repository.deleteDocument(input.auth, documentId);
          } catch (rollbackError) {
            logger.error(
              { err: rollbackError, documentId, userId: input.auth.userId },
              "Failed to rollback document row after upload persistence failure",
            );
          }
        }

        try {
          await storageService.removeObject(storagePath);
        } catch (cleanupError) {
          logger.error(
            { err: cleanupError, storagePath, userId: input.auth.userId },
            "Failed to remove storage object after upload persistence failure",
          );
        }

        throw error;
      }
    },
  };
}

export const defaultDocumentsService = createDocumentsService();
