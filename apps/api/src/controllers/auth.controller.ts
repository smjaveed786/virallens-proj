import type { Request, Response } from "express";
import { AppError } from "../utils/appError.js";
import { sendSuccess } from "../utils/apiResponse.js";

export function getAuthenticatedMe(req: Request, res: Response): void {
  if (!req.auth) {
    throw new AppError(401, "UNAUTHORIZED", "Authentication required");
  }

  // Identity is strictly derived from the verified JWT attached by middleware.
  sendSuccess(
    res,
    {
      userId: req.auth.userId,
      email: req.auth.email,
      fullName: req.auth.fullName,
      role: req.auth.role,
    },
    200,
  );
}
