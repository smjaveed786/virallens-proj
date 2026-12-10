import type { Request, Response } from "express";
import { z } from "zod";
import {
  defaultProfileService,
  type ProfileService,
} from "../services/profile.service.js";
import { sendSuccess } from "../utils/apiResponse.js";
import { AppError } from "../utils/appError.js";

const updateProfileSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, "Full name cannot be empty")
    .max(120, "Full name must be 120 characters or fewer"),
});

export function createProfileController(
  profileService: ProfileService = defaultProfileService,
) {
  return {
    async getMyProfile(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const profile = await profileService.getUserProfile(req.auth);
      sendSuccess(res, { profile }, 200);
    },

    async updateMyProfile(req: Request, res: Response): Promise<void> {
      if (!req.auth) {
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      }

      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid profile update payload",
          parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        );
      }

      const profile = await profileService.updateUserProfile(
        req.auth,
        parsed.data,
      );
      sendSuccess(res, { profile }, 200);
    },
  };
}
