import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load app-level .env first, then monorepo root .env as fallback without overriding.
const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(__dirname, "../../../../.env"),
];

for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

const optionalNonEmptyString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional(),
);

const optionalUrl = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().url().optional(),
);

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:3000"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  JSON_BODY_LIMIT: z.string().min(1).default("1mb"),
  SUPABASE_URL: optionalUrl,
  SUPABASE_PUBLISHABLE_KEY: optionalNonEmptyString,
  SUPABASE_ANON_KEY: optionalNonEmptyString,
  SUPABASE_SECRET_KEY: optionalNonEmptyString,
  SUPABASE_SERVICE_ROLE_KEY: optionalNonEmptyString,
  SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default("virallens-documents"),
  MAX_PDF_UPLOAD_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(10 * 1024 * 1024)
    .default(10 * 1024 * 1024),
  SIGNED_URL_EXPIRES_SECONDS: z.coerce
    .number()
    .int()
    .min(10)
    .max(300)
    .default(60),
  MAX_PDF_PAGES: z.coerce.number().int().min(1).max(1000).default(200),
  PDF_EXTRACTION_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120000)
    .default(30000),
  MAX_EXTRACTED_TEXT_CHARS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(10_000_000)
    .default(2_000_000),
  CHUNK_SIZE_CHARS: z.coerce.number().int().min(100).max(8000).default(1000),
  CHUNK_OVERLAP_CHARS: z.coerce.number().int().min(0).max(4000).default(150),
  GEMINI_API_KEY: optionalNonEmptyString,
  GEMINI_EMBEDDING_MODEL: z
    .literal("gemini-embedding-001")
    .default("gemini-embedding-001"),
  GEMINI_EMBEDDING_DIMENSIONS: z.coerce
    .number()
    .int()
    .refine((value) => value === 1536, {
      message: "GEMINI_EMBEDDING_DIMENSIONS must be 1536 to match the pgvector column",
    })
    .default(1536),
  GEMINI_EMBEDDING_BATCH_SIZE: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50),
  GEMINI_EMBEDDING_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120000)
    .default(30000),
  GEMINI_CHAT_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  GEMINI_CHAT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(120000)
    .default(30000),
  GEMINI_CHAT_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.1),
  GEMINI_CHAT_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .min(64)
    .max(8192)
    .default(1024),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const formattedIssues = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid environment configuration: ${formattedIssues}`);
}

if (parsed.data.CHUNK_OVERLAP_CHARS >= parsed.data.CHUNK_SIZE_CHARS) {
  throw new Error(
    "Invalid environment configuration: CHUNK_OVERLAP_CHARS must be less than CHUNK_SIZE_CHARS",
  );
}

export const env = {
  ...parsed.data,
  supabasePublishableKey:
    parsed.data.SUPABASE_PUBLISHABLE_KEY ?? parsed.data.SUPABASE_ANON_KEY,
  supabaseSecretKey:
    parsed.data.SUPABASE_SECRET_KEY ?? parsed.data.SUPABASE_SERVICE_ROLE_KEY,
};

export const corsOrigins = env.CORS_ORIGIN.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
