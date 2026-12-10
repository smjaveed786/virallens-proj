import { Router, type RequestHandler } from "express";
import { getAuthenticatedMe } from "../controllers/auth.controller.js";

export function createAuthRouter(authMiddleware: RequestHandler): Router {
  const router = Router();

  router.get("/me", authMiddleware, getAuthenticatedMe);

  return router;
}
