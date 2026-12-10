import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import {
  defaultDocumentsRepository,
  type DocumentsRepository,
} from "../repositories/documents.repository.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type {
  DeleteDocumentResult,
  DocumentDownloadResult,
  DocumentExtractionResult,
  ListDocumentsResult,
  UploadDocumentInput,
  UploadDocumentResult,
} from "../types/documents.js";
import { AppError } from "../utils/appError.js";
import { validatePdfUpload } from "../utils/pdfValidation.js";
import {
  defaultPdfExtractionService,
  type PdfExtractionService,
} from "./pdfExtraction.service.js";
import {
  defaultStorageService,
  type StorageService,
} from "./storage.service.js";

export interface DocumentsService {
  uploadPdfDocument(input: UploadDocumentInput): Promise<UploadDocumentResult>;
  listDocuments(
    auth: AuthenticatedUser,
    input: { page: number; limit: number },
  ): Promise<ListDocumentsResult>;
  getDownloadUrl(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<DocumentDownloadResult>;
  deleteDocument(
    auth: AuthenticatedUser,
    documentId: string,
  ): Promise<DeleteDocumentResult>;
  extractDocumentText(
    auth: AuthenticatedUser,
    documentId: string,
    versionId?: string,
  ): Promise<DocumentExtractionResult>;
}

function assertUserOwnedStoragePath(
  userId: string,
  storagePath: string,
): void {
  if (!storagePath.startsWith(`${userId}/`)) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Access to this storage object is denied",
    );
  }
}

export function createDocumentsService(deps: {
  storageService?: StorageService;
  repository?: DocumentsRepository;
  pdfExtractionService?: PdfExtractionService;
  signedUrlExpiresSeconds?: number;
} = {}): DocumentsService {
  const storageService = deps.storageService ?? defaultStorageService;
  const repository = deps.repository ?? defaultDocumentsRepository;
  const pdfExtractionService =
    deps.pdfExtractionService ?? defaultPdfExtractionService;
  const expiresInSeconds =
    deps.signedUrlExpiresSeconds ?? env.SIGNED_URL_EXPIRES_SECONDS;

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

    async listDocuments(
      auth: AuthenticatedUser,
      input: { page: number; limit: number },
    ): Promise<ListDocumentsResult> {
      const { documents, total } = await repository.listDocuments(auth, input);
      const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);

      return {
        documents,
        pagination: {
          page: input.page,
          limit: input.limit,
          total,
          totalPages,
          hasNextPage: input.page < totalPages,
          hasPreviousPage: input.page > 1 && total > 0,
        },
      };
    },

    async getDownloadUrl(
      auth: AuthenticatedUser,
      documentId: string,
    ): Promise<DocumentDownloadResult> {
      const found = await repository.findDocumentWithVersions(auth, documentId);
      if (!found || found.document.userId !== auth.userId) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
      }

      const activeVersion = found.document.currentVersionId
        ? found.versions.find((v) => v.id === found.document.currentVersionId)
        : found.versions[0];

      const targetStoragePath =
        activeVersion?.storagePath ?? found.document.storagePath;

      assertUserOwnedStoragePath(auth.userId, targetStoragePath);

      const { signedUrl } = await storageService.createSignedDownloadUrl({
        storagePath: targetStoragePath,
        expiresInSeconds,
        downloadFileName: found.document.fileName,
      });

      const expiresAt = new Date(
        Date.now() + expiresInSeconds * 1000,
      ).toISOString();

      return {
        documentId: found.document.id,
        fileName: found.document.fileName,
        mimeType: found.document.mimeType,
        fileSizeBytes:
          activeVersion?.fileSizeBytes ?? found.document.fileSizeBytes,
        signedUrl,
        expiresInSeconds,
        expiresAt,
      };
    },

    async deleteDocument(
      auth: AuthenticatedUser,
      documentId: string,
    ): Promise<DeleteDocumentResult> {
      const found = await repository.findDocumentWithVersions(auth, documentId);
      if (!found || found.document.userId !== auth.userId) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
      }

      const uniquePaths = Array.from(
        new Set(
          [
            found.document.storagePath,
            ...found.versions.map((version) => version.storagePath),
          ].filter(Boolean),
        ),
      );

      for (const storagePath of uniquePaths) {
        assertUserOwnedStoragePath(auth.userId, storagePath);
      }

      // Remove Storage objects first so DB remains retryable if Storage fails.
      await storageService.removeObjects(uniquePaths);

      try {
        await repository.deleteDocument(auth, documentId);
      } catch (error) {
        try {
          await repository.markDocumentFailed(auth, documentId);
        } catch (markError) {
          logger.error(
            { err: markError, documentId, userId: auth.userId },
            "Failed to mark document as failed after DB delete error",
          );
        }
        throw error;
      }

      return {
        deletedDocumentId: found.document.id,
        deletedVersionsCount: found.versions.length,
        deletedStorageObjectsCount: uniquePaths.length,
      };
    },

    async extractDocumentText(
      auth: AuthenticatedUser,
      documentId: string,
      versionId?: string,
    ): Promise<DocumentExtractionResult> {
      const found = await repository.findDocumentWithVersions(auth, documentId);
      if (!found || found.document.userId !== auth.userId) {
        throw new AppError(404, "DOCUMENT_NOT_FOUND", "Document not found");
      }

      const targetVersion = versionId
        ? found.versions.find((v) => v.id === versionId)
        : found.document.currentVersionId
          ? found.versions.find((v) => v.id === found.document.currentVersionId)
          : found.versions[0];

      if (!targetVersion || targetVersion.userId !== auth.userId) {
        throw new AppError(
          404,
          "DOCUMENT_VERSION_NOT_FOUND",
          "Document version not found",
        );
      }

      assertUserOwnedStoragePath(auth.userId, targetVersion.storagePath);

      await repository.updateExtractionStatus(auth, {
        documentId: found.document.id,
        versionId: targetVersion.id,
        status: "processing",
        errorMessage: null,
      });

      try {
        const pdfBuffer = await storageService.downloadObject(
          targetVersion.storagePath,
        );
        const extraction = await pdfExtractionService.extractPages(pdfBuffer);

        await repository.updateExtractionStatus(auth, {
          documentId: found.document.id,
          versionId: targetVersion.id,
          status: "ready",
          pageCount: extraction.totalPages,
          errorMessage: null,
        });

        logger.info(
          {
            documentId: found.document.id,
            versionId: targetVersion.id,
            userId: auth.userId,
            totalPages: extraction.totalPages,
            totalCharacters: extraction.totalCharacters,
          },
          "PDF text extraction completed",
        );

        return {
          documentId: found.document.id,
          versionId: targetVersion.id,
          status: "ready",
          extraction,
        };
      } catch (error) {
        const safeErrorMessage =
          error instanceof Error
            ? error.message.slice(0, 500)
            : "PDF text extraction failed";

        try {
          await repository.updateExtractionStatus(auth, {
            documentId: found.document.id,
            versionId: targetVersion.id,
            status: "failed",
            errorMessage: safeErrorMessage,
          });
        } catch (statusError) {
          logger.error(
            {
              err: statusError,
              documentId: found.document.id,
              versionId: targetVersion.id,
              userId: auth.userId,
            },
            "Failed to revert processing status to failed after extraction error",
          );
        }

        logger.warn(
          {
            documentId: found.document.id,
            versionId: targetVersion.id,
            userId: auth.userId,
            errorCode: error instanceof AppError ? error.code : "UNKNOWN",
          },
          "PDF text extraction failed",
        );

        throw error;
      }
    },
  };
}

export const defaultDocumentsService = createDocumentsService();
