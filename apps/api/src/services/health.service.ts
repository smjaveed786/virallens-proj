import { corsOrigins, env } from "../config/env.js";
import type { HealthStatus } from "../types/api.js";

export interface ReadinessChecks {
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  corsConfigured: boolean;
}

export interface ReadinessStatus {
  status: "ready" | "not_ready";
  service: "virallens-api";
  environment: string;
  checks: ReadinessChecks;
  timestamp: string;
}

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

/**
 * Reports non-secret runtime readiness checks without leaking keys or values.
 */
export function getReadinessStatus(): ReadinessStatus {
  const checks: ReadinessChecks = {
    supabaseConfigured: Boolean(
      env.SUPABASE_URL && env.supabasePublishableKey && env.supabaseSecretKey,
    ),
    geminiConfigured: Boolean(env.GEMINI_API_KEY),
    corsConfigured:
      corsOrigins.length > 0 &&
      !corsOrigins.includes("*") &&
      (env.NODE_ENV !== "production" ||
        corsOrigins.every((origin) => origin.startsWith("https://") || origin.startsWith("http://"))),
  };

  const allReady =
    checks.supabaseConfigured && checks.geminiConfigured && checks.corsConfigured;

  return {
    status: allReady ? "ready" : "not_ready",
    service: "virallens-api",
    environment: env.NODE_ENV,
    checks,
    timestamp: new Date().toISOString(),
  };
}
