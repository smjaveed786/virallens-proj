import { Router, type RequestHandler } from "express";
import { createProfileController } from "../controllers/profile.controller.js";
import type { ProfileService } from "../services/profile.service.js";

export function createProfileRouter(
  authMiddleware: RequestHandler,
  profileService?: ProfileService,
): Router {
  const router = Router();
  const controller = createProfileController(profileService);

  router.use(authMiddleware);
  router.get("/", controller.getMyProfile);
  router.patch("/", controller.updateMyProfile);

  return router;
}
