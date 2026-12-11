import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import {
  defaultDocumentsRepository,
  type DocumentsRepository,
} from "../repositories/documents.repository.js";
import type { AuthenticatedUser } from "../types/auth.js";
import type {
  ChunkEmbeddingUpdate,
  DeleteDocumentResult,
  DocumentDownloadResult,
  DocumentEmbeddingResult,
  DocumentExtractionResult,
  DocumentRecord,
  DocumentVersionRecord,
  ListDocumentChunksResult,
  ListDocumentsResult,
  UploadDocumentInput,
  UploadDocumentResult,
} from "../types/documents.js";
import { AppError } from "../utils/appError.js";
import { validatePdfUpload } from "../utils/pdfValidation.js";
import {
  defaultTextChunkingService,
  type TextChunkingService,
} from "./chunking.service.js";
import {
  defaultEmbeddingService,
  EMBEDDING_TASK_TYPES,
  MAX_GEMINI_EMBEDDING_BATCH_SIZE,
  type EmbeddingService,
} from "./embedding.service.js";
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
    options?: {
      versionId?: string;
      chunkSize?: number;
      chunkOverlap?: number;
    },
  ): Promise<DocumentExtractionResult>;
  listDocumentChunks(
    auth: AuthenticatedUser,
    documentId: string,
    input: {
      versionId?: string;
      page: number;
      limit: number;
    },
  ): Promise<ListDocumentChunksResult>;
  embedDocumentChunks(
    auth: AuthenticatedUser,
    documentId: string,
    options?: {
      versionId?: string;
      regenerate?: boolean;
      batchSize?: number;
    },
  ): Promise<DocumentEmbeddingResult>;
}

async function resolveOwnedDocumentVersion(
  repository: DocumentsRepository,
  auth: AuthenticatedUser,
  documentId: string,
  versionId?: string,
): Promise<{ document: DocumentRecord; version: DocumentVersionRecord }> {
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

  return { document: found.document, version: targetVersion };
}

function enrichEmbeddingError(
  error: unknown,
  progress: {
    documentId: string;
    versionId: string;
    model: string;
    totalChunks: number;
    embeddedChunks: number;
    skippedChunks: number;
    failedChunks: number;
  },
): AppError {
  if (error instanceof AppError) {
    return new AppError(error.statusCode, error.code, error.message, progress);
  }
  return new AppError(
    500,
    "EMBEDDING_FAILED",
    "Failed to generate and persist document embeddings",
    progress,
  );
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
  textChunkingService?: TextChunkingService;
  embeddingService?: EmbeddingService;
  signedUrlExpiresSeconds?: number;
} = {}): DocumentsService {
  const storageService = deps.storageService ?? defaultStorageService;
  const repository = deps.repository ?? defaultDocumentsRepository;
  const pdfExtractionService =
    deps.pdfExtractionService ?? defaultPdfExtractionService;
  const textChunkingService =
    deps.textChunkingService ?? defaultTextChunkingService;
  const embeddingService = deps.embeddingService ?? defaultEmbeddingService;
  const expiresInSeconds =
    deps.signedUrlExpiresSeconds ?? env.SIGNED_URL_EXPIRES_SECONDS;
  const inFlightExtractions = new Set<string>();
  const inFlightEmbeddings = new Set<string>();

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
      options: {
        versionId?: string;
        chunkSize?: number;
        chunkOverlap?: number;
      } = {},
    ): Promise<DocumentExtractionResult> {
      const chunkSize = options.chunkSize ?? env.CHUNK_SIZE_CHARS;
      const chunkOverlap = options.chunkOverlap ?? env.CHUNK_OVERLAP_CHARS;
      if (chunkOverlap >= chunkSize) {
        throw new AppError(
          400,
          "INVALID_CHUNKING_CONFIG",
          "chunkOverlap must be smaller than chunkSize",
        );
      }

      const { document, version: targetVersion } =
        await resolveOwnedDocumentVersion(
          repository,
          auth,
          documentId,
          options.versionId,
        );

      assertUserOwnedStoragePath(auth.userId, targetVersion.storagePath);

      const lockKey = `${auth.userId}:${targetVersion.id}`;
      if (inFlightExtractions.has(lockKey)) {
        throw new AppError(
          409,
          "EXTRACTION_IN_PROGRESS",
          "Extraction is already running for this document version",
        );
      }
      if (inFlightEmbeddings.has(lockKey)) {
        throw new AppError(
          409,
          "EMBEDDING_IN_PROGRESS",
          "Embedding generation is currently running for this document version",
        );
      }

      inFlightExtractions.add(lockKey);

      try {
        await repository.updateExtractionStatus(auth, {
          documentId: document.id,
          versionId: targetVersion.id,
          status: "processing",
          errorMessage: null,
        });

        try {
          const pdfBuffer = await storageService.downloadObject(
            targetVersion.storagePath,
          );
          const extraction = await pdfExtractionService.extractPages(pdfBuffer);
          const chunks = textChunkingService.chunkPages(extraction, {
            chunkSize,
            chunkOverlap,
          });

          const chunkCount = await repository.replaceVersionChunks(auth, {
            documentId: document.id,
            versionId: targetVersion.id,
            chunks,
          });

          await repository.updateExtractionStatus(auth, {
            documentId: document.id,
            versionId: targetVersion.id,
            status: "processing",
            pageCount: extraction.totalPages,
            errorMessage: null,
          });

          logger.info(
            {
              documentId: document.id,
              versionId: targetVersion.id,
              userId: auth.userId,
              totalPages: extraction.totalPages,
              totalCharacters: extraction.totalCharacters,
              chunkCount,
            },
            "PDF text extraction and chunking completed",
          );

          return {
            documentId: document.id,
            versionId: targetVersion.id,
            status: "processing",
            extraction,
            chunking: {
              chunkCount,
              chunkSize,
              chunkOverlap,
            },
          };
        } catch (error) {
          const safeErrorMessage =
            error instanceof AppError
              ? error.message.slice(0, 500)
              : "PDF text extraction and chunking failed";

          try {
            await repository.updateExtractionStatus(auth, {
              documentId: document.id,
              versionId: targetVersion.id,
              status: "failed",
              errorMessage: safeErrorMessage,
            });
          } catch (statusError) {
            logger.error(
              {
                err: statusError,
                documentId: document.id,
                versionId: targetVersion.id,
                userId: auth.userId,
              },
              "Failed to revert processing status to failed after extraction error",
            );
          }

          logger.warn(
            {
              documentId: document.id,
              versionId: targetVersion.id,
              userId: auth.userId,
              errorCode: error instanceof AppError ? error.code : "UNKNOWN",
            },
            "PDF text extraction failed",
          );

          throw error;
        }
      } finally {
        inFlightExtractions.delete(lockKey);
      }
    },

    async listDocumentChunks(
      auth: AuthenticatedUser,
      documentId: string,
      input: {
        versionId?: string;
        page: number;
        limit: number;
      },
    ): Promise<ListDocumentChunksResult> {
      const { document, version: targetVersion } =
        await resolveOwnedDocumentVersion(
          repository,
          auth,
          documentId,
          input.versionId,
        );

      const { chunks, total } = await repository.listVersionChunks(auth, {
        documentId: document.id,
        versionId: targetVersion.id,
        page: input.page,
        limit: input.limit,
      });

      const totalPages = total === 0 ? 0 : Math.ceil(total / input.limit);

      return {
        documentId: document.id,
        versionId: targetVersion.id,
        chunks,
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

    async embedDocumentChunks(
      auth: AuthenticatedUser,
      documentId: string,
      options: {
        versionId?: string;
        regenerate?: boolean;
        batchSize?: number;
      } = {},
    ): Promise<DocumentEmbeddingResult> {
      const batchSize = options.batchSize ?? embeddingService.defaultBatchSize;
      if (
        !Number.isInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > MAX_GEMINI_EMBEDDING_BATCH_SIZE
      ) {
        throw new AppError(
          400,
          "INVALID_EMBEDDING_BATCH_SIZE",
          `batchSize must be an integer between 1 and ${MAX_GEMINI_EMBEDDING_BATCH_SIZE}`,
        );
      }

      const { document, version: targetVersion } =
        await resolveOwnedDocumentVersion(
          repository,
          auth,
          documentId,
          options.versionId,
        );

      const lockKey = `${auth.userId}:${targetVersion.id}`;
      if (inFlightExtractions.has(lockKey)) {
        throw new AppError(
          409,
          "EXTRACTION_IN_PROGRESS",
          "Document version is currently being extracted; wait until extraction completes",
        );
      }
      if (inFlightEmbeddings.has(lockKey)) {
        throw new AppError(
          409,
          "EMBEDDING_IN_PROGRESS",
          "Embedding generation is already running for this document version",
        );
      }

      inFlightEmbeddings.add(lockKey);

      const markEmbeddingFailed = async (error: unknown): Promise<void> => {
        const safeErrorMessage =
          error instanceof AppError
            ? error.message.slice(0, 500)
            : "Failed to generate and persist document embeddings";
        try {
          await repository.updateExtractionStatus(auth, {
            documentId: document.id,
            versionId: targetVersion.id,
            status: "failed",
            errorMessage: safeErrorMessage,
          });
        } catch (statusError) {
          logger.error(
            {
              err: statusError,
              documentId: document.id,
              versionId: targetVersion.id,
              userId: auth.userId,
            },
            "Failed to update document status to failed after embedding error",
          );
        }
      };

      try {
        const model = embeddingService.model;
        const dimensions = embeddingService.dimensions;
        const regenerate = options.regenerate ?? false;

        try {
          const allChunks = await repository.listVersionChunksForEmbedding(auth, {
            documentId: document.id,
            versionId: targetVersion.id,
          });

          const totalChunks = allChunks.length;
          if (totalChunks === 0) {
            if (
              document.status !== "ready" ||
              targetVersion.status !== "ready"
            ) {
              await repository.updateExtractionStatus(auth, {
                documentId: document.id,
                versionId: targetVersion.id,
                status: "ready",
                errorMessage: null,
              });
            }
            return {
              documentId: document.id,
              versionId: targetVersion.id,
              model,
              dimensions,
              totalChunks: 0,
              embeddedChunks: 0,
              skippedChunks: 0,
              failedChunks: 0,
              batchesProcessed: 0,
              regenerated: regenerate,
              status: "completed",
            };
          }

          const chunksToEmbed = regenerate
            ? allChunks
            : allChunks.filter(
                (chunk) =>
                  !(chunk.hasEmbedding && chunk.embeddingModel === model),
              );
          const skippedChunks = totalChunks - chunksToEmbed.length;

          if (chunksToEmbed.length === 0) {
            if (
              document.status !== "ready" ||
              targetVersion.status !== "ready"
            ) {
              await repository.updateExtractionStatus(auth, {
                documentId: document.id,
                versionId: targetVersion.id,
                status: "ready",
                errorMessage: null,
              });
            }
            return {
              documentId: document.id,
              versionId: targetVersion.id,
              model,
              dimensions,
              totalChunks,
              embeddedChunks: 0,
              skippedChunks,
              failedChunks: 0,
              batchesProcessed: 0,
              regenerated: regenerate,
              status: "completed",
            };
          }

          if (
            document.status !== "processing" ||
            targetVersion.status !== "processing"
          ) {
            await repository.updateExtractionStatus(auth, {
              documentId: document.id,
              versionId: targetVersion.id,
              status: "processing",
              errorMessage: null,
            });
          }

          let embeddedChunks = 0;
          let batchesProcessed = 0;

          for (let i = 0; i < chunksToEmbed.length; i += batchSize) {
            const batch = chunksToEmbed.slice(i, i + batchSize);
            const texts = batch.map((chunk) => chunk.content);

            let vectors: number[][];
            try {
              vectors = await embeddingService.embedBatch(texts, {
                model,
                taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
              });
            } catch (error) {
              const failedChunks = chunksToEmbed.length - embeddedChunks;
              logger.warn(
                {
                  documentId: document.id,
                  versionId: targetVersion.id,
                  userId: auth.userId,
                  model,
                  embeddedChunks,
                  skippedChunks,
                  failedChunks,
                  errorCode: error instanceof AppError ? error.code : "UNKNOWN",
                },
                "Chunk embedding generation batch failed",
              );
              throw enrichEmbeddingError(error, {
                documentId: document.id,
                versionId: targetVersion.id,
                model,
                totalChunks,
                embeddedChunks,
                skippedChunks,
                failedChunks,
              });
            }

            if (vectors.length !== batch.length) {
              const failedChunks = chunksToEmbed.length - embeddedChunks;
              throw new AppError(
                502,
                "INVALID_EMBEDDING_RESPONSE",
                "Embedding vector count does not match chunk batch size",
                {
                  documentId: document.id,
                  versionId: targetVersion.id,
                  model,
                  totalChunks,
                  embeddedChunks,
                  skippedChunks,
                  failedChunks,
                },
              );
            }

            const embeddedAt = new Date().toISOString();
            const updates: ChunkEmbeddingUpdate[] = batch.map((chunk, idx) => {
              const vector = vectors[idx];
              if (!vector) {
                throw new AppError(
                  502,
                  "INVALID_EMBEDDING_RESPONSE",
                  "Missing vector for chunk in batch",
                );
              }
              return {
                chunkId: chunk.id,
                embedding: vector,
                embeddingModel: model,
                embeddedAt,
              };
            });

            try {
              const { updatedCount } =
                await repository.updateVersionChunkEmbeddings(auth, {
                  documentId: document.id,
                  versionId: targetVersion.id,
                  updates,
                });
              embeddedChunks += updatedCount;
              batchesProcessed += 1;
            } catch (error) {
              const persistedInBatch =
                error instanceof AppError &&
                typeof error.details === "object" &&
                error.details !== null &&
                "persistedInBatch" in error.details &&
                typeof (error.details as { persistedInBatch?: unknown })
                  .persistedInBatch === "number"
                  ? (error.details as { persistedInBatch: number })
                      .persistedInBatch
                  : 0;
              const totalEmbeddedSoFar = embeddedChunks + persistedInBatch;
              const failedChunks = chunksToEmbed.length - totalEmbeddedSoFar;
              throw enrichEmbeddingError(error, {
                documentId: document.id,
                versionId: targetVersion.id,
                model,
                totalChunks,
                embeddedChunks: totalEmbeddedSoFar,
                skippedChunks,
                failedChunks,
              });
            }
          }

          await repository.updateExtractionStatus(auth, {
            documentId: document.id,
            versionId: targetVersion.id,
            status: "ready",
            errorMessage: null,
          });

          logger.info(
            {
              documentId: document.id,
              versionId: targetVersion.id,
              userId: auth.userId,
              model,
              totalChunks,
              embeddedChunks,
              skippedChunks,
              batchesProcessed,
              regenerated: regenerate,
            },
            "Document chunk embeddings generated and persisted",
          );

          return {
            documentId: document.id,
            versionId: targetVersion.id,
            model,
            dimensions,
            totalChunks,
            embeddedChunks,
            skippedChunks,
            failedChunks: 0,
            batchesProcessed,
            regenerated: regenerate,
            status: "completed",
          };
        } catch (error) {
          await markEmbeddingFailed(error);
          throw error;
        }
      } finally {
        inFlightEmbeddings.delete(lockKey);
      }
    },
  };
}

export const defaultDocumentsService = createDocumentsService();
