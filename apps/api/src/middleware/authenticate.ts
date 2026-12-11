import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getSupabaseAdminClient } from "../config/supabase.js";
import type { AuthenticatedUser, TokenVerifier } from "../types/auth.js";
import { AppError } from "../utils/appError.js";

function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader) {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Authorization header is required",
    );
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== "bearer" || !parts[1]) {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Authorization header must use Bearer token format",
    );
  }

  return parts[1];
}

export async function verifySupabaseToken(
  accessToken: string,
): Promise<Omit<AuthenticatedUser, "accessToken">> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.auth.getUser(accessToken);

  if (error || !data.user) {
    throw new AppError(
      401,
      "INVALID_TOKEN",
      "Invalid or expired authentication token",
    );
  }

  const fullNameRaw = data.user.user_metadata?.full_name;
  const fullName =
    typeof fullNameRaw === "string" && fullNameRaw.trim().length > 0
      ? fullNameRaw.trim()
      : null;

  return {
    userId: data.user.id,
    email: data.user.email ?? "",
    fullName,
    role: data.user.role ?? null,
  };
}

export function createAuthMiddleware(
  verifyToken: TokenVerifier = verifySupabaseToken,
): RequestHandler {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const accessToken = extractBearerToken(req.headers.authorization);
      const verifiedUser = await verifyToken(accessToken);

      req.auth = {
        ...verifiedUser,
        accessToken,
      };

      next();
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
        return;
      }
      next(
        new AppError(
          401,
          "UNAUTHORIZED",
          "Failed to verify authentication token",
        ),
      );
    }
  };
}

export const requireAuth = createAuthMiddleware();
