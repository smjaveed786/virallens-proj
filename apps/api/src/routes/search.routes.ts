import { Router, type RequestHandler } from "express";
import { createSearchController } from "../controllers/search.controller.js";
import {
  createSearchRateLimiter,
  type RateLimitConfigOverrides,
} from "../middleware/rateLimit.js";
import type { SearchService } from "../services/search.service.js";

export interface SearchRouterOptions {
  searchService?: SearchService;
  enableRateLimiting?: boolean;
  searchRateLimitOptions?: RateLimitConfigOverrides;
}

export function createSearchRouter(
  authMiddleware: RequestHandler,
  options: SearchRouterOptions = {},
): Router {
  const router = Router();
  const controller = createSearchController(options.searchService);
  const middlewares: RequestHandler[] = [authMiddleware];

  if (options.enableRateLimiting !== false) {
    middlewares.push(createSearchRateLimiter(options.searchRateLimitOptions));
  }

  router.post("/", ...middlewares, controller.search);

  return router;
}
