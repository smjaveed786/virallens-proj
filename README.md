# ViralLens — Chat With Your Documents

ViralLens is a full-stack AI Document Intelligence platform that lets users upload PDF documents, index them into page-aware vector embeddings, run semantic search, and ask grounded questions with clickable, verifiable page-level citations and persistent conversation history.

- **GitHub Repository:** https://github.com/smjaveed786/virallens-proj
- **Live Frontend (Vercel):** https://virallens-web-zeta.vercel.app
- **Live Backend API (Render):** https://virallens-api-j8mx.onrender.com

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Features](#2-features)
3. [Technology Stack](#3-technology-stack)
4. [System Architecture](#4-system-architecture)
5. [How RAG Works](#5-how-rag-works)
6. [Database Design](#6-database-design)
7. [Local Setup](#7-local-setup)
8. [Environment Variables](#8-environment-variables)
9. [Deployment](#9-deployment)
10. [Testing and Validation](#10-testing-and-validation)
11. [Engineering Decisions and Trade-Offs](#11-engineering-decisions-and-trade-offs)
12. [What Is Not Implemented](#12-what-is-not-implemented)
13. [Known Limitations and Biggest Product Risks](#13-known-limitations-and-biggest-product-risks)
14. [Future Improvements](#14-future-improvements)

---

## 1. Project Overview

### What ViralLens Does

ViralLens provides an end-to-end workspace for private PDF knowledge management and Retrieval-Augmented Generation (RAG):

1. Users authenticate and upload PDF documents to private cloud storage.
2. The backend extracts text page-by-page, splits it into overlapping chunks with 1-based page numbers, and generates 1536-dimensional Gemini embeddings stored in PostgreSQL (`pgvector`).
3. Users can run semantic similarity search across their library or ask natural-language questions in a persistent chat workspace—either across all uploaded documents or scoped to a single document.
4. Answers are strictly grounded in retrieved document excerpts and include clickable `[Source N]` citations that open the exact chunk excerpt, page number, similarity score, and a short-lived signed PDF download link.

### The Problem It Solves

- **Manual PDF search is slow and brittle:** Keyword search (`Ctrl+F`) misses paraphrased concepts, and scanning long reports or manuals page by page is time-consuming.
- **Unverified AI answers are risky:** Standard LLM chat interfaces often hallucinate facts or cannot point to the exact document and page where a claim originated.
- **Multi-tenant data privacy:** Uploading sensitive PDFs requires strict per-user isolation at the storage, API, and database query layers.

### Main Use Cases

- **Research & Technical Paper Q&A:** Query dense PDFs and verify claims against exact page-level excerpts.
- **Policy, Manual & Contract Lookup:** Search across multiple uploaded PDFs using semantic meaning rather than exact keywords.
- **Single-Document Deep Dive:** Launch a conversation scoped to a specific document (`?documentId=<uuid>`) for focused analysis.

---

## 2. Features

### Authentication and User Accounts
- Email/password registration (`/signup`) and login (`/login`) powered by Supabase Auth.
- Email/PKCE and OTP confirmation callback handler at `/auth/callback` with open-redirect sanitization (`sanitizeNextPath`).
- Automatic `public.profiles` row provisioning via the `on_auth_user_created` PostgreSQL trigger.
- Next.js 16 session refresh and route guard in `apps/web/src/proxy.ts` protecting `/dashboard`, `/dashboard/search`, and `/dashboard/chat`.
- Server-side JWT verification in `apps/api/src/middleware/authenticate.ts` (`supabase.auth.getUser(accessToken)`); user identity is always derived from the verified JWT, never from client-supplied `user_id` fields.
- Profile retrieval and `fullName` updates via `GET /api/profile` and `PATCH /api/profile`.

### PDF Upload and Document Management
- Multipart PDF upload (`POST /api/documents`) via `multer` (memory storage) with MIME type validation, `%PDF-` magic-byte signature verification, and a 10 MB (`10485760` bytes) limit.
- Private storage path convention: `{userId}/{documentId}/{versionId}.pdf` inside the `virallens-documents` bucket.
- Automatic rollback/cleanup of Storage objects and database rows if upload or version creation fails partway.
- Document status lifecycle: `pending` -> `processing` -> `ready` (or `failed` on error).
- Paginated document listing (`GET /api/documents`), short-lived signed download URLs (`GET /api/documents/:id/download`, default 60s expiry), and full deletion (`DELETE /api/documents/:id`) across Storage and PostgreSQL.
- Public HTTP DTO sanitization (`apps/api/src/utils/documentDto.ts`) strips internal fields such as `userId`, `storagePath`, `fileHash`, and `errorMessage`.

### Document Text Extraction
- Server-side PDF text extraction (`POST /api/documents/:id/extract`) using `pdfjs-dist` (`pdfjs-dist/legacy/build/pdf.mjs`) with network/font/eval features disabled (`useWorkerFetch: false`, `useSystemFonts: false`, `disableFontFace: true`).
- Enforces configurable safety limits: max pages (`MAX_PDF_PAGES=200`), max extracted characters (`MAX_EXTRACTED_TEXT_CHARS=2000000`), and extraction timeout (`PDF_EXTRACTION_TIMEOUT_MS=30000`).
- Rejects password-protected (`422 PDF_PASSWORD_PROTECTED`), malformed (`422 INVALID_PDF_CONTENT`), and image-only/unextractable PDFs (`422 PDF_NO_EXTRACTABLE_TEXT`).
- Uses a process-local in-memory lock to prevent concurrent extraction on the same document version.

### Text Chunking and Embeddings
- Page-aware overlapping character chunking (`apps/api/src/services/chunking.service.ts`) with default `CHUNK_SIZE_CHARS=1000` and `CHUNK_OVERLAP_CHARS=150`.
- Aligns chunk boundaries cleanly (preferring paragraph breaks `\n\n`, line breaks `\n`, sentence endings, and whitespace) and preserves 1-based `page_number`, sequential `chunk_index`, and estimated `token_count` (`Math.ceil(text.length / 4)`).
- Batched embedding generation (`POST /api/documents/:id/embed`) using Google Gemini `gemini-embedding-001` at `1536` dimensions (`GEMINI_EMBEDDING_DIMENSIONS=1536`) with explicit L2 normalization for truncated Matryoshka vectors.
- Uses task-specific embedding modes: `RETRIEVAL_DOCUMENT` for stored chunks and `RETRIEVAL_QUERY` for search/chat queries.
- Supports resumable embedding (only processes unembedded chunks unless `regenerate: true` is passed) with exponential-backoff retries and per-request timeouts. Documents transition to `ready` only after all chunks are embedded.

### Vector Similarity Search
- `POST /api/search` and `/dashboard/search` perform semantic similarity search over embedded chunks using PostgreSQL `pgvector` cosine distance (`<=>`) and an HNSW index.
- Supports `topK` (1–20, default 5) and optional `documentId` / `versionId` scoping.
- Executes via the `SECURITY INVOKER` RPC `public.match_document_chunks`, restricting results to `auth.uid()` and active `current_version_id` versions.

### AI-Powered Document Chat
- `POST /api/chat` and `/dashboard/chat` provide grounded Q&A using `gemini-3.5-flash-lite` (default temperature `0.1`, max output tokens `1024`).
- Supports workspace-wide Q&A or single-document immutable conversation scope (`documentId`).
- Wraps retrieved excerpts and conversation history in XML tags (`<document_context>`, `<source ...>`, `<prior_user_message>`, `<prior_assistant_message>`) with XML escaping to mitigate prompt injection from untrusted PDF content.
- Short-circuits without calling the chat model if vector retrieval returns zero chunks, returning a deterministic insufficient-context response.

### Page-Level Citations
- Implemented end-to-end: the system prompt instructs the model to cite facts inline as `[Source N]`.
- `extractAndValidateCitations` in `apps/api/src/services/chat.service.ts` validates every `[Source ...]` marker against the retrieved chunks, rejecting malformed or fabricated source indices with `502 CHAT_INVALID_CITATIONS`.
- Verified citations (including `chunkId`, `documentId`, `documentVersionId`, `documentTitle`, `fileName`, `pageNumber`, `chunkIndex`, and `similarity`) are persisted in `messages.citations` (`jsonb`) and rendered as interactive `[Source N]` badges in the chat UI.
- Clicking a citation opens `CitationDetailDialog`, which resolves the exact chunk text by `chunkId` via `GET /api/documents/:id/chunks` and provides a signed PDF download button.

### Conversation Management
- `GET /api/conversations`, `GET /api/conversations/:id`, and `DELETE /api/conversations/:id` manage persistent conversations.
- Automatically titles new conversations from the first user message (truncated to 80 characters).
- Chronological message history (`user` and `assistant` turns) is stored in `public.messages` and bounded to a character budget (`MAX_CHAT_HISTORY_CHARS=8000`, up to `12` recent turns) when sent to Gemini.
- Frontend sidebar (`ConversationSidebar`) lets users switch between, inspect, and delete conversations.

### User Data Isolation and Access Control
- Every protected API route requires a valid `Authorization: Bearer <supabase_access_token>` header.
- Database queries execute through `createSupabaseUserClient(accessToken)` using the Supabase publishable/anon key + user JWT so PostgreSQL Row Level Security (RLS) policies enforce ownership on every row.
- Private Storage bucket (`virallens-documents`) enforces folder-segment RLS (`(storage.foldername(name))[1] = auth.uid()::text`).
- Per-user rate limiters (`express-rate-limit` keyed on `req.auth.userId`) protect upload, extract, embed, search, and chat endpoints.
- Pino HTTP logger redacts `req.headers.authorization`, `req.headers.cookie`, `*.accessToken`, and `*.apiKey`.

---

## 3. Technology Stack

Verified directly from `package.json`, `apps/web/package.json`, `apps/api/package.json`, and `supabase/migrations/`:

| Layer | Technologies & Versions |
| :--- | :--- |
| **Monorepo** | npm workspaces (`apps/*`, `packages/*`), `concurrently` `^10.1.0`, Node.js `>= 20` |
| **Frontend (`@virallens/web`)** | Next.js `16.5.1` (App Router), React `19.3.1`, TypeScript `^5`, Tailwind CSS `4.3.3`, `@tailwindcss/turbopack` `4.3.3`, `radix-ui` `^1.8.4`, `shadcn` `^4.24.1`, `lucide-react` `^1.90.0`, `class-variance-authority` `^0.7.1`, `tw-animate-css` `^1.4.0`, `@supabase/ssr` `^0.12.7`, `@supabase/supabase-js` `^2.120.0`, ESLint `^10` (`eslint-config-next` `16.5.1`) |
| **Backend (`@virallens/api`)** | Express `^5.3.0`, TypeScript `^7.0.2` (`ES2023` / `NodeNext`), `tsx` `^4.23.15`, `helmet` `^9.0.0`, `cors` `^2.8.6`, `zod` `^4.6.7`, `pino` `^10.4.0`, `pino-http` `^11.0.0`, `express-rate-limit` `^8.7.6`, `multer` `^2.5.0`, `pdfjs-dist` `^6.5.438`, `dotenv` `^18.0.10`, `@supabase/supabase-js` `^2.120.0`, `@google/genai` `^3.9.0` |
| **Database, Auth & Storage** | Supabase PostgreSQL, Supabase Auth, Supabase Storage (`virallens-documents` private bucket), `pgcrypto`, `pgvector` (`extensions.vector(1536)` + HNSW cosine index) |
| **AI Models** | Google Gemini `gemini-embedding-001` (1536-dim embeddings) and `gemini-3.5-flash-lite` (grounded chat generation) |

---

## 4. System Architecture

### Communication & Isolation Model

- **Frontend -> Supabase Auth:** Next.js (`@supabase/ssr`) handles signup, login, cookie-based session persistence, `/auth/callback` code/OTP exchange, and session refresh in `apps/web/src/proxy.ts`.
- **Frontend -> Backend API:** `apps/web/src/lib/api/client.ts` reads the current Supabase session access token in the browser and sends `Authorization: Bearer <jwt>` requests to `NEXT_PUBLIC_API_URL`.
- **Backend API -> Supabase:**
  - `authenticate.ts` verifies the Bearer JWT via the Supabase admin client (`supabase.auth.getUser(accessToken)`).
  - Data repositories (`documents.repository.ts`, `search.repository.ts`, `conversations.repository.ts`) create a **request-scoped user client** (`createSupabaseUserClient(accessToken)`) so PostgreSQL RLS policies remain strictly enforced.
  - The admin client (`getSupabaseAdminClient()`) is restricted to server-side token verification and Storage object operations/cleanup.
- **Backend API -> Google Gemini:** `embedding.service.ts` and `chatGeneration.service.ts` call `@google/genai` server-side using `GEMINI_API_KEY` with abort timeouts and retry backoff.

```mermaid
flowchart LR
  User["User Browser"] -->|"Next.js App Router + @supabase/ssr"| Web["Frontend (@virallens/web)"]
  Web -->|"Auth & Session Cookies"| SupaAuth["Supabase Auth"]
  Web -->|"HTTPS + Bearer JWT"| API["Backend API (@virallens/api)"]
  API -->|"Verify JWT (auth.getUser)"| SupaAuth
  API -->|"RLS-Scoped SQL & RPC"| PG["Supabase PostgreSQL + pgvector"]
  API -->|"Private PDF Upload / Signed URLs"| Storage["Supabase Storage (virallens-documents)"]
  API -->|"Embeddings & Grounded Chat"| Gemini["Google Gemini API"]
```

---

## 5. How RAG Works

ViralLens implements a custom, end-to-end RAG pipeline across `apps/api/src/services/`:

1. **PDF Upload (`POST /api/documents`):**
   - `multer` receives the PDF in memory (max 10 MB). `validatePdfUpload` checks file size, MIME type, and `%PDF-` magic bytes.
   - The raw PDF is uploaded to private Supabase Storage at `{userId}/{documentId}/{versionId}.pdf`, and `documents` + `document_versions` rows are created with `status = 'pending'`.

2. **Text Extraction (`POST /api/documents/:id/extract`):**
   - `storage.service.ts` downloads the PDF bytes from private Storage.
   - `PdfJsExtractionService` (`pdfExtraction.service.ts`) parses the PDF with `pdfjs-dist`, reconstructing lines per page and preserving 1-based page numbers while enforcing `MAX_PDF_PAGES`, `MAX_EXTRACTED_TEXT_CHARS`, and `PDF_EXTRACTION_TIMEOUT_MS`.

3. **Chunking (`chunking.service.ts`):**
   - Extracted pages are split into overlapping character chunks (default `1000` chars, `150` char overlap) respecting paragraph, line, sentence, and word boundaries.
   - Each chunk records `chunkIndex`, `pageNumber`, `content`, `tokenCount` estimate, and character-offset `metadata`, and is saved in `public.document_chunks`.

4. **Embedding Generation (`POST /api/documents/:id/embed`):**
   - `EmbeddingService` sends unembedded chunk texts in batches (default `50`, max `100`) to `gemini-embedding-001` with `taskType: "RETRIEVAL_DOCUMENT"` and `outputDimensionality: 1536`.
   - Vectors are L2-normalized (`l2NormalizeTruncatedVector`) before storage.

5. **Vector Storage (`documents.repository.ts`):**
   - Embeddings, `embedding_model`, and `embedded_at` are persisted to `public.document_chunks`, indexed by `idx_document_chunks_embedding_hnsw` (`hnsw (embedding extensions.vector_cosine_ops)`).
   - Once all chunks for the version are embedded, `documents.status` and `document_versions.status` are updated to `'ready'`.

6. **Similarity Retrieval (`POST /api/search` & `search.service.ts`):**
   - The user's query is embedded with `taskType: "RETRIEVAL_QUERY"` at `1536` dimensions.
   - `public.match_document_chunks` computes cosine similarity (`1.0 - (dc.embedding <=> p_query_embedding)`) under RLS, filtering to `auth.uid()`, matching `embedding_model`, optional `documentId`, and active `current_version_id` (unless `versionId` is specified), returning up to `topK` (default `5`, max `20`) chunks.

7. **Context Construction (`chat.service.ts`):**
   - If `0` chunks are retrieved, `ChatService` skips Gemini generation and returns `INSUFFICIENT_CONTEXT_ANSWER` with empty citations.
   - Otherwise, retrieved chunks are formatted as numbered `<source index="N" ...>` XML blocks inside `<document_context>` up to `MAX_RETRIEVED_CONTEXT_CHARS=16000`.
   - Up to `12` recent conversation turns (`MAX_CHAT_HISTORY_CHARS=8000`) are wrapped in `<prior_user_message>` / `<prior_assistant_message>` tags with XML escaping.

8. **AI Response Generation and Citations (`chatGeneration.service.ts` & `chat.service.ts`):**
   - `gemini-3.5-flash-lite` generates an answer under `GROUNDED_SYSTEM_INSTRUCTION`, which requires inline `[Source N]` citations and forbids fabricating sources.
   - `extractAndValidateCitations` verifies every `[Source ...]` marker against the retrieved source indices (throwing `502 CHAT_INVALID_CITATIONS` on any invalid marker), persists both the user and assistant messages (with `citations` and `token_usage`) to `public.messages`, and returns the verified response.

---

## 6. Database Design

All schema, RLS, Storage, and `pgvector` definitions live in `supabase/migrations/` and must be applied in order:

### Tables & Relationships

| Table | Purpose | Key Columns & Relationships |
| :--- | :--- | :--- |
| `public.profiles` | User profile (1:1 with `auth.users`) | `id` (PK, FK -> `auth.users.id` `ON DELETE CASCADE`), `email`, `full_name`, `avatar_url`. Auto-populated by `handle_new_user()` trigger. |
| `public.documents` | Uploaded PDF metadata | `id` (PK), `user_id` (FK -> `profiles.id` `ON DELETE CASCADE`), `title`, `file_name`, `mime_type`, `file_size_bytes`, `storage_path`, `status` (`pending` \| `processing` \| `ready` \| `failed`), `current_version_id` (FK -> `document_versions.id` `ON DELETE SET NULL`). |
| `public.document_versions` | Versioned file & processing state | `id` (PK), `document_id` (FK -> `documents.id` `ON DELETE CASCADE`), `user_id` (FK -> `profiles.id` `ON DELETE CASCADE`), `version_number` (`UNIQUE(document_id, version_number)`), `storage_path`, `file_hash`, `file_size_bytes`, `page_count`, `status`, `error_message`. |
| `public.document_chunks` | Extracted chunks & vector embeddings | `id` (PK), `document_id` (FK -> `documents.id` `ON DELETE CASCADE`), `document_version_id` (FK -> `document_versions.id` `ON DELETE CASCADE`), `user_id` (FK -> `profiles.id` `ON DELETE CASCADE`), `chunk_index`, `page_number` (`>= 1`), `content`, `token_count`, `metadata` (`jsonb`), `embedding` (`extensions.vector(1536)`), `embedding_model`, `embedded_at`. Indexed with HNSW (`m = 16`, `ef_construction = 64`). |
| `public.conversations` | Persistent chat sessions | `id` (PK), `user_id` (FK -> `profiles.id` `ON DELETE CASCADE`), `document_id` (nullable FK -> `documents.id` `ON DELETE SET NULL`), `title` (default `'New Conversation'`). |
| `public.messages` | Chat messages & citations | `id` (PK), `conversation_id` (FK -> `conversations.id` `ON DELETE CASCADE`), `user_id` (FK -> `profiles.id` `ON DELETE CASCADE`), `role` (`user` \| `assistant` \| `system`), `content`, `citations` (`jsonb`), `token_usage` (`jsonb`). |

### Row Level Security (RLS) & RPC

- RLS is enabled on all six tables (`202612100002_enable_rls_and_policies.sql`).
- Cross-table ownership checks use non-recursive `SECURITY DEFINER` helpers (`public.user_owns_document`, `public.user_owns_document_version`, `public.user_owns_conversation`) with `search_path = public, pg_temp` to avoid circular RLS evaluation between `documents` and `document_versions`.
- `public.match_document_chunks(...)` (`202612110003_vector_similarity_search.sql`) is `SECURITY INVOKER`, revoked from `PUBLIC` and `anon`, granted only to `authenticated`, and clamps `p_match_count` between `1` and `20`.

### Storage Bucket Configuration

- `202612110001_storage_bucket_and_policies.sql` creates/updates the private bucket `virallens-documents` (`public = false`, `file_size_limit = 10485760`, `allowed_mime_types = ['application/pdf']`).
- Four RLS policies on `storage.objects` (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) restrict authenticated users to objects whose first folder segment equals `auth.uid()::text`.

---

## 7. Local Setup

### Prerequisites

- **Node.js:** `>= 20`
- **npm:** `>= 10`
- A **Supabase** project with Database, Auth, and Storage enabled
- A **Google Gemini API key** with access to `gemini-embedding-001` and `gemini-3.5-flash-lite`

### 1. Clone the Repository

```bash
git clone https://github.com/smjaveed786/virallens-proj.git
cd virallens-proj
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Apply Supabase Migrations & Configure Auth URLs

In **Supabase Dashboard -> SQL Editor** (or via Supabase CLI), run all five migrations in this exact order:

1. `supabase/migrations/202612100001_initial_schema.sql`
2. `supabase/migrations/202612100002_enable_rls_and_policies.sql`
3. `supabase/migrations/202612110001_storage_bucket_and_policies.sql`
4. `supabase/migrations/202612110002_pgvector_embeddings.sql`
5. `supabase/migrations/202612110003_vector_similarity_search.sql`

Then, in **Supabase Dashboard -> Authentication -> URL Configuration**:
- Set **Site URL** to `http://localhost:3000`.
- Add `http://localhost:3000/auth/callback` to **Redirect URLs**.

### 4. Configure Environment Variables

Using [`.env.example`](.env.example) as a template:
- Create `apps/api/.env` (or a root `.env`) with the backend variables.
- Create `apps/web/.env.local` with the `NEXT_PUBLIC_*` frontend variables.

### 5. Run Frontend and Backend

Start both workspaces together from the repository root:

```bash
npm run dev
```

- Frontend (`@virallens/web`): `http://localhost:3000`
- Backend API (`@virallens/api`): `http://localhost:5000` (health check: `http://localhost:5000/api/health`)

### Root-Level Scripts (`package.json`)

| Script | Command | Description |
| :--- | :--- | :--- |
| `npm run dev` | `concurrently ...` | Starts both `@virallens/web` and `@virallens/api` in watch/dev mode. |
| `npm run dev:web` | `npm run dev --workspace=@virallens/web` | Starts Next.js dev server only (`apps/web`). |
| `npm run dev:api` | `npm run dev --workspace=@virallens/api` | Starts Express API via `tsx watch src/server.ts` (`apps/api`). |
| `npm run build` | `npm run build --workspaces --if-present` | Compiles `@virallens/api` (`tsc`) and builds `@virallens/web` (`next build`). |
| `npm start` | `concurrently ...` | Starts built production servers for both workspaces. |
| `npm run typecheck` | `npm run typecheck --workspaces --if-present` | Runs TypeScript type-checking in both workspaces. |
| `npm run lint` | `npm run lint --workspaces --if-present` | Runs ESLint in `@virallens/web` (`@virallens/api` has no lint script). |
| `npm test` | `npm run test --workspaces --if-present` | Runs `@virallens/api` test suites (`apps/web` has no `test` script in `package.json`). |

---

## 8. Environment Variables

Reference template: [`.env.example`](.env.example). Never commit `.env` or `.env.local` files or expose server secrets in `NEXT_PUBLIC_*` variables.

### Backend API (`apps/api/.env` or root `.env`)

| Variable | Default / Example | Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | `development` | Runtime mode (`development`, `test`, `production`). `production` enables strict startup validation. |
| `PORT` | `5000` | HTTP port for the Express server. |
| `CORS_ORIGIN` | `http://localhost:3000` | Comma-separated allowed frontend origin(s). Wildcard `*` is rejected in production. |
| `TRUST_PROXY` | `false` (code default) | Reverse-proxy hop setting (`false`, `true`, or `1`–`10`). Set to `1` behind a single proxy like Render. |
| `LOG_LEVEL` | `info` | Pino log level (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`). |
| `JSON_BODY_LIMIT` | `1mb` | Express JSON and URL-encoded body size limit. |
| `SUPABASE_URL` | `https://<ref>.supabase.co` | Supabase project URL (required in production). |
| `SUPABASE_PUBLISHABLE_KEY` | — | Supabase publishable/anon key (also accepts `SUPABASE_ANON_KEY`; required in production). |
| `SUPABASE_SECRET_KEY` | — | **Server-only** Supabase secret/service-role key (also accepts `SUPABASE_SERVICE_ROLE_KEY`; required in production). |
| `SUPABASE_STORAGE_BUCKET` | `virallens-documents` | Private Supabase Storage bucket name. |
| `MAX_PDF_UPLOAD_BYTES` | `10485760` | Maximum PDF upload size in bytes (max 10 MB). |
| `SIGNED_URL_EXPIRES_SECONDS` | `60` | Signed PDF download URL lifetime (10–300 seconds). |
| `MAX_PDF_PAGES` | `200` | Maximum pages allowed per PDF during extraction (1–1000). |
| `PDF_EXTRACTION_TIMEOUT_MS` | `30000` | Timeout in ms for PDF text extraction (1000–120000). |
| `MAX_EXTRACTED_TEXT_CHARS` | `2000000` | Maximum total extracted characters per PDF. |
| `CHUNK_SIZE_CHARS` | `1000` | Target chunk size in characters (100–8000). |
| `CHUNK_OVERLAP_CHARS` | `150` | Character overlap between consecutive chunks (must be `< CHUNK_SIZE_CHARS`). |
| `GEMINI_API_KEY` | — | **Server-only** Google Gemini API key (required in production). |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | Gemini embedding model (validated as literal `gemini-embedding-001`). |
| `GEMINI_EMBEDDING_DIMENSIONS` | `1536` | Embedding vector size (must be `1536` to match `pgvector` column). |
| `GEMINI_EMBEDDING_BATCH_SIZE` | `50` | Number of chunks per embedding API call (1–100). |
| `GEMINI_EMBEDDING_TIMEOUT_MS` | `30000` | Timeout in ms per embedding batch request. |
| `GEMINI_CHAT_MODEL` | `gemini-3.5-flash-lite` | Gemini model used for grounded RAG chat responses. |
| `GEMINI_CHAT_TIMEOUT_MS` | `30000` | Timeout in ms for chat generation requests. |
| `GEMINI_CHAT_TEMPERATURE` | `0.1` | Sampling temperature for grounded answers (0–2). |
| `GEMINI_CHAT_MAX_OUTPUT_TOKENS` | `1024` | Max tokens generated per assistant turn (64–8192). |

### Frontend Web (`apps/web/.env.local`)

| Variable | Example | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:5000` | Base URL of the Express API. Required in production (`NODE_ENV=production`). |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` | Supabase project URL for browser and SSR auth clients. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | — | Public Supabase publishable/anon key (also accepts `NEXT_PUBLIC_SUPABASE_ANON_KEY`). |

---

## 9. Deployment

ViralLens is deployed with a split architecture (configured via platform dashboards; no `vercel.json` or `render.yaml` is checked into the repository):

- **Frontend (Vercel):** https://virallens-web-zeta.vercel.app
  - Root directory: `apps/web` (or monorepo workspace build `npm run build --workspace=@virallens/web`)
  - Required env vars:
    - `NEXT_PUBLIC_API_URL=https://virallens-api-j8mx.onrender.com`
    - `NEXT_PUBLIC_SUPABASE_URL`
    - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- **Backend API (Render):** https://virallens-api-j8mx.onrender.com
  - Build: `npm install && npm run build --workspace=@virallens/api`
  - Start: `npm run start --workspace=@virallens/api`
  - Required env vars:
    - `NODE_ENV=production`
    - `PORT` (provided by Render)
    - `CORS_ORIGIN=https://virallens-web-zeta.vercel.app` (exact origin, no trailing slash, no `*`)
    - `TRUST_PROXY=1` (so `express-rate-limit` and Express handle reverse-proxy headers accurately)
    - `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`
  - Health checks: `GET /api/health` (`200 OK`) and `GET /api/health/ready` (`200 OK` when Supabase, Gemini, and CORS checks pass, `503` otherwise).
  - **Operational note:** Run `@virallens/api` as a **single instance** (see [Known Limitations](#13-known-limitations-and-biggest-product-risks)) and ensure proxy request timeouts accommodate synchronous extraction, embedding, and chat calls (recommended 45–60s+).
- **Supabase Auth Production Configuration:**
  - Set **Site URL** to `https://virallens-web-zeta.vercel.app` and add `https://virallens-web-zeta.vercel.app/auth/callback` to **Redirect URLs**.

---

## 10. Testing and Validation

All checks below were executed directly against the current repository:

| Check | Command | Verified Result | Notes |
| :--- | :--- | :--- | :--- |
| **Backend API Tests** | `npm test` | **22 suites, 113 tests passed, 0 failed** | Runs `tsx --test tests/*.test.ts` in `apps/api`. Uses mocked/injected providers and repositories for unit & HTTP integration tests. |
| **Frontend Utility Tests (Windows)** | `apps\api\node_modules\.bin\tsx.cmd --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts` | **4 suites, 20 tests passed, 0 failed** | Tests `apiClient`, `chatUtils`, `formatters`, and `workspaceNav`. |
| **Frontend Utility Tests (macOS/Linux)** | `./apps/api/node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts` | Equivalent command for POSIX shells | `apps/web/package.json` does not define a `test` script, so root `npm test` skips `apps/web`. |
| **TypeScript Typecheck** | `npm run typecheck` | **Passed (exit code 0)** | Runs `tsc -p tsconfig.json --noEmit` (`@virallens/api`) and `next typegen && tsc --noEmit` (`@virallens/web`). |
| **ESLint** | `npm run lint` | **Passed (exit code 0)** | Runs `eslint` in `@virallens/web`; `@virallens/api` has no lint script. |

---

## 11. Engineering Decisions and Trade-Offs

- **Custom RAG Pipeline (No Heavy Orchestration Framework):** Built directly with `@google/genai`, `pdfjs-dist`, and SQL RPCs rather than LangChain/LlamaIndex. This keeps bundle/runtime overhead low and enables strict custom invariants—such as XML prompt-injection boundaries, zero-chunk short-circuiting, and hard rejection (`502 CHAT_INVALID_CITATIONS`) of fabricated `[Source N]` markers. Trade-off: more explicit boilerplate for chunking, batching, and retry logic.
- **PostgreSQL + `pgvector` Instead of a Dedicated Vector DB:** Storing chunks, embeddings, metadata, and conversations in a single Supabase PostgreSQL database eliminates cross-database synchronization drift and allows `match_document_chunks` to run as `SECURITY INVOKER` under the same RLS policies as `documents` and `document_versions`. Trade-off: vector search scales within PostgreSQL rather than a horizontally sharded vector store.
- **1536-Dimensional `gemini-embedding-001` with L2 Normalization:** `pgvector` HNSW indexes support up to 2000 dimensions for standard `vector` columns. Truncating `gemini-embedding-001` (native 3072 dims) to `1536` dims and explicitly L2-normalizing each vector enables fast HNSW cosine similarity indexing (`m = 16`, `ef_construction = 64`) while preserving retrieval quality.
- **Request-Scoped RLS Clients Over Global Admin Queries:** Data repositories execute queries with the user's JWT (`createSupabaseUserClient(accessToken)`), treating PostgreSQL RLS as a defense-in-depth boundary alongside API-layer ownership checks.

---

## 12. What Is Not Implemented

Based on inspection of the codebase:

- **OCR for Scanned/Image-Only PDFs:** PDFs without selectable text layers fail with `422 PDF_NO_EXTRACTABLE_TEXT`.
- **Multi-Version Document Upload UI/API:** The PostgreSQL schema (`document_versions` and `documents.current_version_id`) supports multiple versions, but the current upload flow only creates version `1`.
- **Streaming Chat Responses:** `POST /api/chat` is a synchronous request/response endpoint returning JSON after generation and citation verification complete (no SSE or WebSocket token streaming).
- **Distributed Rate Limiting & Locking:** Rate limiters (`express-rate-limit` default memory store) and in-flight locks (`Set<string>` for extraction, embedding, and conversation turns) are process-local.
- **OAuth / Social Login & Password Reset UI:** Only email/password signup and login are implemented in `AuthForm.tsx`.
- **Non-PDF File Formats:** Only `application/pdf` files are accepted; DOCX, TXT, Markdown, and CSV uploads are not supported.
- **End-to-End Browser Tests & API Linting:** There is no Playwright/Cypress E2E suite, and `@virallens/api` has no ESLint script.

---

## 13. Known Limitations and Biggest Product Risks

- **Single API Instance Constraint:** Scaling `@virallens/api` horizontally across multiple replicas without moving rate limits and in-flight locks to Redis (or similar shared state) would allow per-user rate-limit bypass and concurrent write races on the same conversation or document version.
- **Synchronous Long-Running Requests:** PDF extraction, batched Gemini embedding, and RAG chat all run inline within HTTP request handlers. Large PDFs or Gemini latency spikes can hit reverse-proxy request timeouts (especially on hosted platforms with 30–60s request limits).
- **Page-Scoped Chunking & Heuristic Token Counts:** Chunking runs independently per page, so sentences spanning page boundaries are split across chunks, and `tokenCount` is estimated (`Math.ceil(text.length / 4)`) rather than computed by a model tokenizer. Complex multi-column layouts or tables in PDFs may also lose structural formatting during `pdfjs-dist` text reconstruction.
- **External Provider Dependency:** Embeddings and chat depend entirely on the Google Gemini API (`gemini-embedding-001`, `gemini-3.5-flash-lite`); upstream rate limits (`429`) or outages directly block indexing and chat.

---

## 14. Future Improvements

- **Background Job Queue for Ingestion:** Offload PDF extraction and Gemini embedding to an async worker queue (e.g., BullMQ + Redis or Supabase Edge/Queue) with real-time progress polling or webhooks.
- **Shared Redis State:** Back `express-rate-limit` and conversation/document locks with Redis to support multi-instance horizontal scaling.
- **Streaming Chat (SSE):** Stream verified tokens incrementally to `/dashboard/chat` while validating `[Source N]` citations.
- **Multi-Version Re-Upload & Diffing:** Expose UI/API support for uploading new versions of an existing document using the existing `document_versions` schema.
- **Hybrid Search & Reranking:** Combine `pgvector` cosine similarity with PostgreSQL full-text search (`tsvector`/BM25) for exact keyword/identifier queries.
- **OCR Fallback & Additional Formats:** Add optional OCR for scanned PDFs and parsers for DOCX/Markdown/TXT.
- **Automated E2E & CI Checks:** Add Playwright E2E tests against a staging Supabase project and ESLint configuration for `@virallens/api`.
