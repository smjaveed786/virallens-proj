import type { Request, Response } from "express";
import { getHealthStatus } from "../services/health.service.js";
import { sendSuccess } from "../utils/apiResponse.js";

export function getHealth(_req: Request, res: Response): void {
  const health = getHealthStatus();
  sendSuccess(res, health, 200);
}
