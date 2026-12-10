import { env } from "../config/env.js";
import type { HealthStatus } from "../types/api.js";

export function getHealthStatus(): HealthStatus {
  return {
    status: "ok",
    service: "virallens-api",
    environment: env.NODE_ENV,
    version: process.env.npm_package_version ?? "1.0.0",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}
