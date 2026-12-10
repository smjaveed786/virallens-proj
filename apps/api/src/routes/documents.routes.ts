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

  const middlewares: RequestHandler[] = [authMiddleware];
  if (options.enableRateLimiting !== false) {
    middlewares.push(createUploadRateLimiter());
  }
  middlewares.push(uploadMiddleware);

  router.post("/", ...middlewares, controller.uploadDocument);

  return router;
}
