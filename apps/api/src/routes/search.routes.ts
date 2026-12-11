import { Router, type RequestHandler } from "express";
import { createSearchController } from "../controllers/search.controller.js";
import type { SearchService } from "../services/search.service.js";

export interface SearchRouterOptions {
  searchService?: SearchService;
}

export function createSearchRouter(
  authMiddleware: RequestHandler,
  options: SearchRouterOptions = {},
): Router {
  const router = Router();
  const controller = createSearchController(options.searchService);

  router.post("/", authMiddleware, controller.search);

  return router;
}
