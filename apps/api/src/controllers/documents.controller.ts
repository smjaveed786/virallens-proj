import type { Request, Response } from "express";
import { z } from "zod";
import {
  defaultDocumentsService,
  type DocumentsService,
} from "../services/documents.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { AppError } from "../utils/appError.js";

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
          parsedBody.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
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

      sendSuccess(res, result, 201);
    },
  };
}
