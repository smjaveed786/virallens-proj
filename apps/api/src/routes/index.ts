import { Router } from "express";
import {
  createAuthMiddleware,
  verifySupabaseToken,
} from "../middleware/authenticate.js";
import type { ProfileService } from "../services/profile.service.js";
import type { TokenVerifier } from "../types/auth.js";
import { createAuthRouter } from "./auth.routes.js";
import healthRouter from "./health.routes.js";
import { createProfileRouter } from "./profile.routes.js";

export interface ApiRouterOptions {
  tokenVerifier?: TokenVerifier;
  profileService?: ProfileService;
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

  return apiRouter;
}

export default createApiRouter();
