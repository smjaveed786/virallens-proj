import { Router, type RequestHandler } from "express";
import { createDocumentsController } from "../controllers/documents.controller.js";
import { createUploadRateLimiter } from "../middleware/rateLimit.js";
import { uploadSinglePdf } from "../middleware/upload.js";
import type { DocumentsService } from "../services/documents.service.js";

export interface DocumentsRouterOptions {
  documentsService?: DocumentsService;
  uploadMiddleware?: RequestHandler;
  enableRateLimiting?: boolean;
}

export function createDocumentsRouter(
  authMiddleware: RequestHandler,
  options: DocumentsRouterOptions = {},
): Router {
  const router = Router();
  const controller = createDocumentsController(options.documentsService);
  const uploadMiddleware = options.uploadMiddleware ?? uploadSinglePdf;

  const uploadMiddlewares: RequestHandler[] = [authMiddleware];
  if (options.enableRateLimiting !== false) {
    uploadMiddlewares.push(createUploadRateLimiter());
  }
  uploadMiddlewares.push(uploadMiddleware);

  router.get("/", authMiddleware, controller.listDocuments);
  router.get("/:id/download", authMiddleware, controller.downloadDocument);
  router.get("/:id/chunks", authMiddleware, controller.listDocumentChunks);
  router.post("/:id/extract", authMiddleware, controller.extractDocumentText);
  router.post("/:id/embed", authMiddleware, controller.embedDocument);
  router.delete("/:id", authMiddleware, controller.deleteDocument);
  router.post("/", ...uploadMiddlewares, controller.uploadDocument);

  return router;
}
