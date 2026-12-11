import type { Request, Response } from "express";
import { z } from "zod";
import {
  defaultDocumentsService,
  type DocumentsService,
} from "../services/documents.service.js";
import { MAX_GEMINI_EMBEDDING_BATCH_SIZE } from "../services/embedding.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { AppError } from "../utils/appError.js";
import {
  toDeleteDocumentResponseDto,
  toDocumentDownloadResponseDto,
  toDocumentEmbeddingResponseDto,
  toDocumentExtractionResponseDto,
  toListDocumentChunksResponseDto,
  toListDocumentsResponseDto,
  toUploadDocumentResponseDto,
} from "../utils/documentDto.js";

const optionalTitleSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim().length === 0 ? undefined : value,
  z
    .string()
    .trim()
    .min(1, "Document title cannot be empty")
    .max(200, "Document title must be 200 characters or fewer")
    .optional(),
);

// Only accept title; any client-supplied user_id or ownership fields are stripped.
const uploadBodySchema = z.object({
  title: optionalTitleSchema,
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const documentIdParamsSchema = z.object({
  id: z.string().uuid("Invalid document ID format"),
});

const extractBodySchema = z
  .object({
    versionId: z.string().uuid("Invalid version ID format").optional(),
    chunkSize: z.coerce.number().int().min(100).max(8000).optional(),
    chunkOverlap: z.coerce.number().int().min(0).max(4000).optional(),
  })
  .refine(
    (data) =>
      data.chunkSize === undefined ||
      data.chunkOverlap === undefined ||
      data.chunkOverlap < data.chunkSize,
    {
      message: "chunkOverlap must be smaller than chunkSize",
      path: ["chunkOverlap"],
    },
  );

const listChunksQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  versionId: z.string().uuid("Invalid version ID format").optional(),
});

const embedBodySchema = z.object({
  versionId: z.string().uuid("Invalid version ID format").optional(),
  regenerate: z.boolean().default(false),
  batchSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_GEMINI_EMBEDDING_BATCH_SIZE)
    .optional(),
});

function formatZodIssues(issues: z.ZodIssue[]) {
  return issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export function createDocumentsController(
  documentsService: DocumentsService = defaultDocumentsService,
) {
  return {
    async uploadDocument(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      if (!req.file) {
        throw new AppError(
          400,
          "MISSING_FILE",
          "A PDF file in the 'file' form field is required",
        );
      }

      const parsedBody = uploadBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid upload metadata",
          formatZodIssues(parsedBody.error.issues),
        );
      }

      const result = await documentsService.uploadPdfDocument({
        auth: req.auth,
        ...(parsedBody.data.title !== undefined
          ? { title: parsedBody.data.title }
          : {}),
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        buffer: req.file.buffer,
      });

      sendSuccess(res, toUploadDocumentResponseDto(result), 201);
    },

    async listDocuments(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedQuery = listQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid pagination query parameters",
          formatZodIssues(parsedQuery.error.issues),
        );
      }

      const result = await documentsService.listDocuments(
        req.auth,
        parsedQuery.data,
      );
      sendSuccess(res, toListDocumentsResponseDto(result), 200);
    },

    async downloadDocument(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedParams = documentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid document ID",
          formatZodIssues(parsedParams.error.issues),
        );
      }

      const result = await documentsService.getDownloadUrl(
        req.auth,
        parsedParams.data.id,
      );
      sendSuccess(res, toDocumentDownloadResponseDto(result), 200);
    },

    async deleteDocument(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedParams = documentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid document ID",
          formatZodIssues(parsedParams.error.issues),
        );
      }

      const result = await documentsService.deleteDocument(
        req.auth,
        parsedParams.data.id,
      );
      sendSuccess(res, toDeleteDocumentResponseDto(result), 200);
    },

    async extractDocumentText(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedParams = documentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid document ID",
          formatZodIssues(parsedParams.error.issues),
        );
      }

      const parsedBody = extractBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid extraction request body",
          formatZodIssues(parsedBody.error.issues),
        );
      }

      const result = await documentsService.extractDocumentText(
        req.auth,
        parsedParams.data.id,
        {
          ...(parsedBody.data.versionId !== undefined
            ? { versionId: parsedBody.data.versionId }
            : {}),
          ...(parsedBody.data.chunkSize !== undefined
            ? { chunkSize: parsedBody.data.chunkSize }
            : {}),
          ...(parsedBody.data.chunkOverlap !== undefined
            ? { chunkOverlap: parsedBody.data.chunkOverlap }
            : {}),
        },
      );
      sendSuccess(res, toDocumentExtractionResponseDto(result), 200);
    },

    async listDocumentChunks(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedParams = documentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid document ID",
          formatZodIssues(parsedParams.error.issues),
        );
      }

      const parsedQuery = listChunksQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid chunk query parameters",
          formatZodIssues(parsedQuery.error.issues),
        );
      }

      const result = await documentsService.listDocumentChunks(
        req.auth,
        parsedParams.data.id,
        {
          page: parsedQuery.data.page,
          limit: parsedQuery.data.limit,
          ...(parsedQuery.data.versionId !== undefined
            ? { versionId: parsedQuery.data.versionId }
            : {}),
        },
      );
      sendSuccess(res, toListDocumentChunksResponseDto(result), 200);
    },

    async embedDocument(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsedParams = documentIdParamsSchema.safeParse(req.params);
      if (!parsedParams.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid document ID",
          formatZodIssues(parsedParams.error.issues),
        );
      }

      const parsedBody = embedBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid embedding request body",
          formatZodIssues(parsedBody.error.issues),
        );
      }

      const result = await documentsService.embedDocumentChunks(
        req.auth,
        parsedParams.data.id,
        {
          regenerate: parsedBody.data.regenerate,
          ...(parsedBody.data.versionId !== undefined
            ? { versionId: parsedBody.data.versionId }
            : {}),
          ...(parsedBody.data.batchSize !== undefined
            ? { batchSize: parsedBody.data.batchSize }
            : {}),
        },
      );
      sendSuccess(res, toDocumentEmbeddingResponseDto(result), 200);
    },
  };
}
