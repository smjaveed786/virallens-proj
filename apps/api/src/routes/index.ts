import { Router, type RequestHandler } from "express";
import {
  createAuthMiddleware,
  verifySupabaseToken,
} from "../middleware/authenticate.js";
import type { DocumentsService } from "../services/documents.service.js";
import type { ProfileService } from "../services/profile.service.js";
import type { SearchService } from "../services/search.service.js";
import type { TokenVerifier } from "../types/auth.js";
import { createAuthRouter } from "./auth.routes.js";
import { createDocumentsRouter } from "./documents.routes.js";
import healthRouter from "./health.routes.js";
import { createProfileRouter } from "./profile.routes.js";
import { createSearchRouter } from "./search.routes.js";

export interface ApiRouterOptions {
  tokenVerifier?: TokenVerifier;
  profileService?: ProfileService;
  documentsService?: DocumentsService;
  searchService?: SearchService;
  uploadMiddleware?: RequestHandler;
  enableRateLimiting?: boolean;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const apiRouter = Router();
  const authMiddleware = createAuthMiddleware(
    options.tokenVerifier ?? verifySupabaseToken,
  );

  apiRouter.use("/health", healthRouter);
  apiRouter.use("/auth", createAuthRouter(authMiddleware));
  apiRouter.use(
    "/profile",
    createProfileRouter(authMiddleware, options.profileService),
  );
  apiRouter.use(
    "/documents",
    createDocumentsRouter(authMiddleware, {
      ...(options.documentsService
        ? { documentsService: options.documentsService }
        : {}),
      ...(options.uploadMiddleware
        ? { uploadMiddleware: options.uploadMiddleware }
        : {}),
      ...(options.enableRateLimiting !== undefined
        ? { enableRateLimiting: options.enableRateLimiting }
        : {}),
    }),
  );
  apiRouter.use(
    "/search",
    createSearchRouter(authMiddleware, {
      ...(options.searchService
        ? { searchService: options.searchService }
        : {}),
    }),
  );

  return apiRouter;
}

export default createApiRouter();
