# ViralLens

Full-stack AI Document Intelligence platform built as an npm monorepo with Next.js App Router (`apps/web`), Express + TypeScript (`apps/api`), Supabase (PostgreSQL, Row Level Security, Private Storage, Auth, `pgvector`), and Google Gemini (`gemini-embedding-001` and `gemini-3.5-flash-lite`).

Users can create an account, upload PDF documents to private storage, extract page-level text into overlapping chunks, generate 1536-dimensional embeddings, and ask grounded questions with clickable `[Source N]` page citations and persistent conversation history.

---

## Architecture & Technology Stack

- **Frontend (`@virallens/web` in `apps/web`):** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, shadcn/ui primitives, Lucide icons, `@supabase/ssr`.
- **Backend (`@virallens/api` in `apps/api`):** Express 5, strict TypeScript (`ES2023` / `NodeNext`), Helmet, CORS, Pino HTTP logging with token/key redaction, Zod validation, `express-rate-limit`, `multer`, `pdfjs-dist`, `@google/genai`, `@supabase/supabase-js`.
- **Database, Auth & Storage (`supabase/migrations/`):** PostgreSQL with ownership-based RLS, private Supabase Storage bucket (`virallens-documents`), `pgvector` `extensions.vector(1536)` + HNSW cosine similarity index, and a `SECURITY INVOKER` vector search RPC.

---

## Monorepo Structure

```text
virallens/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── config/        # Environment validation, Pino logger, Supabase clients
│   │   │   ├── controllers/   # Request/response handlers for auth, profile, documents, search, chat, health
│   │   │   ├── middleware/    # JWT authentication, multer PDF upload, rate limiting, error handling
│   │   │   ├── repositories/  # User-scoped RLS PostgreSQL & pgvector queries
│   │   │   ├── routes/        # Express routers mounted under /api
│   │   │   ├── services/      # PDF extraction, chunking, Gemini embeddings/chat, storage, RAG orchestration
│   │   │   ├── types/         # Shared API TypeScript domain & DTO interfaces
│   │   │   └── utils/         # DTO sanitizers, PDF validation, Gemini retry/timeout helpers
│   │   └── tests/             # Node test-runner API suites (22 suites)
│   └── web/
│       ├── src/
│       │   ├── app/           # App Router pages (/, /login, /signup, /auth/callback, /dashboard, /dashboard/search, /dashboard/chat)
│       │   ├── components/    # Auth UI, workspace shell, PDF library, RAG chat workspace, shadcn/ui primitives
│       │   ├── lib/           # Authenticated API client, Supabase SSR/browser clients, citation/nav/format utils
│       │   ├── types/         # Frontend DTO & API contracts
│       │   └── proxy.ts       # Next.js 16 session refresh and route guard
│       └── tests/             # Node test-runner frontend utility/client suites (4 suites)
├── supabase/
│   └── migrations/            # Ordered PostgreSQL, RLS, Storage, and pgvector migrations
├── .env.example               # Template environment configuration (never commit real secrets)
├── package.json               # Root npm workspaces & orchestration scripts
└── README.md
```

---

## Prerequisites & Installation

- **Node.js:** `>= 20`
- **npm:** `>= 10`
- A **Supabase** project (Database, Auth, and Storage enabled)
- A **Google Gemini API key** with access to `gemini-embedding-001` and `gemini-3.5-flash-lite`

Install dependencies from the repository root:

```bash
npm install
```

---

## Supabase Configuration & Database Migrations

Apply all five SQL migrations in **Supabase Dashboard -> SQL Editor** (or via Supabase CLI) in this **exact order**:

1. `supabase/migrations/202612100001_initial_schema.sql` — Creates `profiles`, `documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, indexes, constraints, and `handle_new_user()` auth trigger.
2. `supabase/migrations/202612100002_enable_rls_and_policies.sql` — Enables RLS on all six tables and creates non-recursive `SECURITY DEFINER` ownership helper functions and user-scoped policies.
3. `supabase/migrations/202612110001_storage_bucket_and_policies.sql` — Creates private Storage bucket `virallens-documents` (10 MB limit, `application/pdf` only) and four folder-segment ownership RLS policies on `storage.objects`.
4. `supabase/migrations/202612110002_pgvector_embeddings.sql` — Enables `vector` in `extensions`, adds `embedding extensions.vector(1536)`, `embedding_model`, `embedded_at`, consistency checks, and HNSW cosine index (`idx_document_chunks_embedding_hnsw`).
5. `supabase/migrations/202612110003_vector_similarity_search.sql` — Creates the `SECURITY INVOKER` `public.match_document_chunks` RPC scoped to `auth.uid()` and active document versions.

### Supabase Auth URL Settings

In **Supabase Dashboard -> Authentication -> URL Configuration**:
- **Local development:** set Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/callback` to Redirect URLs.
- **Production:** set Site URL to your deployed frontend origin (for example `https://app.example.com`) and add `https://app.example.com/auth/callback` to Redirect URLs.

---

## Environment Variables

Use [`.env.example`](.env.example) as the reference template. Keep `.env` and `.env.local` out of Git.

> **Security rule:** `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) and `GEMINI_API_KEY` are **server-only** backend secrets. Never place them in `apps/web/.env.local` or prefix any secret with `NEXT_PUBLIC_`.

### 1. Backend API (`apps/api/.env` or root `.env`)

- **Core server:** `NODE_ENV`, `PORT` (default `5000`), `CORS_ORIGIN` (comma-separated exact frontend origin(s), default `http://localhost:3000`), `TRUST_PROXY` (`false` locally; set to reverse-proxy hop count such as `1` in production), `LOG_LEVEL`, `JSON_BODY_LIMIT`
- **Supabase:** `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (or `SUPABASE_ANON_KEY`), `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`), `SUPABASE_STORAGE_BUCKET` (default `virallens-documents`)
- **PDF & chunking limits:** `MAX_PDF_UPLOAD_BYTES` (`10485760`), `SIGNED_URL_EXPIRES_SECONDS` (`60`), `MAX_PDF_PAGES` (`200`), `PDF_EXTRACTION_TIMEOUT_MS` (`30000`), `MAX_EXTRACTED_TEXT_CHARS` (`2000000`), `CHUNK_SIZE_CHARS` (`1000`), `CHUNK_OVERLAP_CHARS` (`150`)
- **Gemini:** `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL` (`gemini-embedding-001`), `GEMINI_EMBEDDING_DIMENSIONS` (`1536`), `GEMINI_EMBEDDING_BATCH_SIZE` (`50`), `GEMINI_EMBEDDING_TIMEOUT_MS` (`30000`), `GEMINI_CHAT_MODEL` (`gemini-3.5-flash-lite`), `GEMINI_CHAT_TIMEOUT_MS` (`30000`), `GEMINI_CHAT_TEMPERATURE` (`0.1`), `GEMINI_CHAT_MAX_OUTPUT_TOKENS` (`1024`)

When `NODE_ENV=production`, the API fails fast at startup if `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`, or explicit non-wildcard `CORS_ORIGIN` is missing or invalid.

### 2. Frontend Web (`apps/web/.env.local`)

- `NEXT_PUBLIC_API_URL` (e.g., `http://localhost:5000` locally; **required** exact deployed API HTTPS origin in production)
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`)

---

## Core Implemented Features

1. **Authentication & Protected Routes:** Email/password signup and login with Supabase Auth, PKCE/OTP callback exchange at `/auth/callback`, automatic `public.profiles` row creation via DB trigger, Next.js session refresh in `apps/web/src/proxy.ts`, server-guarded `/dashboard`, `/dashboard/search`, and `/dashboard/chat`, and JWT verification in `apps/api/src/middleware/authenticate.ts` (never trusting client-supplied `user_id`).
2. **PDF Upload & Private Storage:** Validates MIME type, `%PDF-` signature, and 10 MB size limit; uploads privately under `{userId}/{documentId}/{versionId}.pdf`; cleans up partial DB/Storage state on failure; serves short-lived signed download URLs; safely deletes multi-version Storage objects and DB rows; strips internal `userId`/`storagePath`/`fileHash`/`errorMessage` fields from public HTTP DTOs.
3. **Text Extraction & Page-Aware Chunking:** Extracts page text via `pdfjs-dist` with page-count, character-count, and timeout guards; splits into overlapping ordered chunks preserving 1-based page numbers in `public.document_chunks`.
4. **Gemini Embeddings & pgvector Search:** Generates 1536-dimensional `gemini-embedding-001` vectors (`RETRIEVAL_DOCUMENT` for chunks, `RETRIEVAL_QUERY` for queries) with retries, timeouts, and resumability; marks documents `ready` only once all chunk embeddings are persisted (reverting to `failed` on embedding errors); queries `public.match_document_chunks` under RLS and active-version isolation, exposed in `/dashboard/search`.
5. **Grounded RAG Chat & Citations:** Supports workspace-wide or single-document immutable conversation scope; XML-escapes untrusted PDF context and history; validates every `[Source N]` marker against retrieved chunks; returns insufficient-context responses without calling Gemini when retrieval returns zero chunks; persists user/assistant messages and citations; displays interactive `[Source N]` citation detail dialogs and conversation history in `/dashboard/chat`.

---

## Frontend Routes (`apps/web`)

- `/` — Public ViralLens SaaS landing page
- `/signup` — Account registration
- `/login` — Email/password login
- `/auth/callback` — Supabase Auth email/PKCE confirmation callback
- `/dashboard` — Authenticated PDF knowledge library & upload workspace
- `/dashboard/search` — Authenticated pgvector semantic document search workspace
- `/dashboard/chat` — Authenticated RAG chat workspace (supports `?documentId=<uuid>`)

---

## API Endpoint Reference (`apps/api`)

All protected endpoints require `Authorization: Bearer <supabase_access_token>` and enforce per-user ownership via RLS.

| Method & Path | Auth | Per-User Rate Limit | Purpose |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | None | Liveness probe (`200 OK`) |
| `GET /api/health/ready` | Public | None | Non-secret config readiness checks (`200` / `503`) |
| `GET /api/auth/me` | JWT | None | Returns verified identity derived from JWT |
| `GET /api/profile` | JWT | None | Returns authenticated user's profile |
| `PATCH /api/profile` | JWT | None | Updates authenticated user's `fullName` |
| `POST /api/documents` | JWT | 30 / 15 min | Uploads PDF (`file` field, <= 10 MB, optional `title`) |
| `GET /api/documents` | JWT | None | Lists user's documents (`?page=1&limit=20`) |
| `GET /api/documents/:id/download` | JWT | None | Returns short-lived signed Storage download URL |
| `DELETE /api/documents/:id` | JWT | None | Deletes document records and private Storage objects |
| `POST /api/documents/:id/extract` | JWT | 20 / 15 min | Extracts PDF pages and persists chunks (`versionId`, `chunkSize`, `chunkOverlap`) |
| `GET /api/documents/:id/chunks` | JWT | None | Paginated chunks (`?page=1&limit=20&versionId=...`) |
| `POST /api/documents/:id/embed` | JWT | 20 / 15 min | Generates/persists Gemini chunk embeddings (`versionId`, `regenerate`, `batchSize`) |
| `POST /api/search` | JWT | 30 / 1 min | Semantic pgvector similarity search (`query`, `topK`, `documentId`, `versionId`) |
| `POST /api/chat` | JWT | 20 / 1 min | Grounded RAG Q&A with `[Source N]` citations (`message`, `conversationId`, `documentId`, `versionId`, `topK`) |
| `GET /api/conversations` | JWT | None | Lists user's conversations (`?page=1&limit=20`) |
| `GET /api/conversations/:id` | JWT | None | Fetches conversation metadata and chronological messages (`?limit=50`) |
| `DELETE /api/conversations/:id` | JWT | None | Deletes conversation and cascaded messages |

---

## Development, Testing & Build Commands

### Run Development Servers

```bash
npm run dev
```

Starts `@virallens/web` on `http://localhost:3000` and `@virallens/api` on `http://localhost:5000`. Individual workspaces can be started with `npm run dev:web` or `npm run dev:api`.

### Run Tests (API & Frontend Separately)

Root `npm test` runs **only `@virallens/api` tests** (`apps/web/package.json` does not define a `test` script):

- **Backend API tests (all 22 suites):**
  ```bash
  npm test
  ```

- **Frontend utility & API client tests (4 suites, using `@virallens/api`'s `tsx`):**
  - Windows PowerShell:
    ```powershell
    apps\api\node_modules\.bin\tsx.cmd --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts
    ```
  - macOS / Linux (`bash`):
    ```bash
    ./apps/api/node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts
    ```

### Typecheck, Lint & Production Builds

- **Workspace TypeScript checks (`@virallens/api` + `@virallens/web`):**
  ```bash
  npm run typecheck
  ```
- **ESLint (`@virallens/web`; `@virallens/api` has no lint script):**
  ```bash
  npm run lint
  ```
- **Production builds for both workspaces:**
  ```bash
  npm run build
  ```
  (Or individually: `npm run build --workspace=@virallens/api` and `npm run build --workspace=@virallens/web`.)

---

## Production Deployment Sequence & Operational Requirements

1. **Apply Supabase Migrations & Auth Settings:**
   Execute all five migrations (`202612100001` through `202612110003`) in order against your production Supabase project, and configure production **Site URL** plus `<FRONTEND_ORIGIN>/auth/callback` in Supabase Auth Redirect URLs.
2. **Deploy Backend (`@virallens/api`) as a Single Instance:**
   - Provision `NODE_ENV=production`, `PORT`, exact `CORS_ORIGIN`, `TRUST_PROXY=1` (when behind a single reverse proxy), `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, and `GEMINI_API_KEY`.
   - Build and start:
     ```bash
     npm run build --workspace=@virallens/api
     npm run start --workspace=@virallens/api
     ```
   - **Reverse-proxy & timeout settings:** Configure reverse proxies/load balancers with a request timeout of at least **45–60 seconds** (for synchronous `POST /api/chat` with `GEMINI_CHAT_TIMEOUT_MS=30000` plus retries, and PDF extraction/embedding).
   - Verify `GET /api/health` returns `200 OK` and `GET /api/health/ready` returns `200 OK`.
3. **Deploy Frontend (`@virallens/web`):**
   - Provision `NEXT_PUBLIC_API_URL` (exact HTTPS API origin), `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   - Ensure the hosting reverse proxy forwards the public `Host` header unchanged so `/auth/callback` constructs redirects against your public origin.
   - Build and start:
     ```bash
     npm run build --workspace=@virallens/web
     npm run start --workspace=@virallens/web
     ```
4. **Post-Deploy Smoke Test:**
   With a disposable test account, verify `/signup`, `/login`, PDF upload -> extraction -> embedding -> Ready state, `/dashboard/search`, grounded RAG chat + `[Source N]` citation inspection, signed download, and document/conversation deletion.

---

## Known Limitations

- **Single API instance required:** Rate limiters (`express-rate-limit` memory store) and in-flight extraction, embedding, and conversation locks (`Set<string>`) live in process-local memory and are not shared across multiple API replicas.
- **No OCR for scanned PDFs:** Image-only or scanned PDFs without extractable text fail safely with `422 PDF_NO_EXTRACTABLE_TEXT`.
- **No multi-version upload UI/API:** The PostgreSQL schema and search RPC support `document_versions` and `current_version_id`, but the current API/UI only creates version `1` on document upload.
- **Non-streaming chat responses:** `POST /api/chat` returns synchronous JSON once embedding, retrieval, generation, and citation verification finish (no SSE/token streaming).
- **Root test/lint coverage:** Root `npm test` runs API tests only (run frontend tests separately as shown above), and `@virallens/api` has no ESLint script.
