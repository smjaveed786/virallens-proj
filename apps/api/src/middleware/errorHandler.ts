import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import type { ApiErrorResponse } from "../types/api.js";
import { AppError } from "../utils/appError.js";

interface HttpSyntaxError extends SyntaxError {
  status?: number;
  type?: string;
}

function isMalformedJsonError(err: unknown): err is HttpSyntaxError {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as HttpSyntaxError).status === 400
  );
}

function mapMulterError(err: multer.MulterError): AppError {
  if (err.code === "LIMIT_FILE_SIZE") {
    const maxMb = Math.floor(env.MAX_PDF_UPLOAD_BYTES / (1024 * 1024));
    return new AppError(
      413,
      "FILE_TOO_LARGE",
      `File size exceeds the ${maxMb} MB maximum limit`,
    );
  }

  if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
    return new AppError(
      400,
      "INVALID_UPLOAD_FIELD",
      "Upload exactly one PDF file using the 'file' form field",
    );
  }

  return new AppError(400, "UPLOAD_ERROR", err.message);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response<ApiErrorResponse>,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    const exposeDetails =
      err.details !== undefined &&
      (err.statusCode < 500 || env.NODE_ENV !== "production");

    if (err.statusCode >= 500) {
      logger.error(
        {
          code: err.code,
          statusCode: err.statusCode,
          method: req.method,
          path: req.originalUrl,
        },
        err.message,
      );
    }

    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(exposeDetails ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    const mapped = mapMulterError(err);
    res.status(mapped.statusCode).json({
      success: false,
      error: {
        code: mapped.code,
        message: mapped.message,
      },
    });
    return;
  }

  if (isMalformedJsonError(err)) {
    res.status(400).json({
      success: false,
      error: {
        code: "INVALID_JSON",
        message: "Request body contains malformed JSON",
      },
    });
    return;
  }

  logger.error(
    { err, method: req.method, path: req.originalUrl },
    "Unhandled application error",
  );

  const message =
    env.NODE_ENV === "production"
      ? "An unexpected internal error occurred"
      : err instanceof Error
        ? err.message
        : "Unknown error";

  res.status(500).json({
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message,
    },
  });
}
