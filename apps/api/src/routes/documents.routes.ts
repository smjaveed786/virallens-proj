import { Router, type RequestHandler } from "express";
import { createDocumentsController } from "../controllers/documents.controller.js";
import {
  createEmbedRateLimiter,
  createExtractRateLimiter,
  createUploadRateLimiter,
  type RateLimitConfigOverrides,
} from "../middleware/rateLimit.js";
import { uploadSinglePdf } from "../middleware/upload.js";
import type { DocumentsService } from "../services/documents.service.js";

export interface DocumentsRouterOptions {
  documentsService?: DocumentsService;
  uploadMiddleware?: RequestHandler;
  enableRateLimiting?: boolean;
  uploadRateLimitOptions?: RateLimitConfigOverrides;
  extractRateLimitOptions?: RateLimitConfigOverrides;
  embedRateLimitOptions?: RateLimitConfigOverrides;
}

function buildRateLimitedMiddlewares(
  authMiddleware: RequestHandler,
  enableRateLimiting: boolean,
  limiterFactory: (overrides?: RateLimitConfigOverrides) => RequestHandler,
  overrides?: RateLimitConfigOverrides,
  trailingMiddlewares: RequestHandler[] = [],
): RequestHandler[] {
  const middlewares: RequestHandler[] = [authMiddleware];
  if (enableRateLimiting) {
    middlewares.push(limiterFactory(overrides));
  }
  return [...middlewares, ...trailingMiddlewares];
}

export function createDocumentsRouter(
  authMiddleware: RequestHandler,
  options: DocumentsRouterOptions = {},
): Router {
  const router = Router();
  const controller = createDocumentsController(options.documentsService);
  const uploadMiddleware = options.uploadMiddleware ?? uploadSinglePdf;
  const rateLimitingEnabled = options.enableRateLimiting !== false;

  const uploadMiddlewares = buildRateLimitedMiddlewares(
    authMiddleware,
    rateLimitingEnabled,
    createUploadRateLimiter,
    options.uploadRateLimitOptions,
    [uploadMiddleware],
  );
  const extractMiddlewares = buildRateLimitedMiddlewares(
    authMiddleware,
    rateLimitingEnabled,
    createExtractRateLimiter,
    options.extractRateLimitOptions,
  );
  const embedMiddlewares = buildRateLimitedMiddlewares(
    authMiddleware,
    rateLimitingEnabled,
    createEmbedRateLimiter,
    options.embedRateLimitOptions,
  );

  router.get("/", authMiddleware, controller.listDocuments);
  router.get("/:id/download", authMiddleware, controller.downloadDocument);
  router.get("/:id/chunks", authMiddleware, controller.listDocumentChunks);
  router.post(
    "/:id/extract",
    ...extractMiddlewares,
    controller.extractDocumentText,
  );
  router.post("/:id/embed", ...embedMiddlewares, controller.embedDocument);
  router.delete("/:id", authMiddleware, controller.deleteDocument);
  router.post("/", ...uploadMiddlewares, controller.uploadDocument);

  return router;
}
