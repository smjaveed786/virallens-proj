import type { Request, Response } from "express";
import {
  getHealthStatus,
  getReadinessStatus,
} from "../services/health.service.js";
import { sendSuccess } from "../utils/apiResponse.js";

export function getHealth(_req: Request, res: Response): void {
  const health = getHealthStatus();
  sendSuccess(res, health, 200);
}

export function getReadiness(_req: Request, res: Response): void {
  const readiness = getReadinessStatus();
  if (readiness.status === "ready") {
    sendSuccess(res, readiness, 200);
    return;
  }

  res.status(503).json({
    success: false,
    error: {
      code: "SERVICE_NOT_READY",
      message: "API is missing required runtime configuration",
      details: readiness,
    },
  });
}
