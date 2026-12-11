# AI-Assisted Engineering Workflow — ViralLens

This document describes the AI-assisted software development workflow used to build, validate, and deploy **ViralLens** (`@virallens/web` and `@virallens/api`), based on inspection of the repository, Git commit history, configuration files, and verified build/test outputs.

---

## 1. AI Tools Used

Based on verifiable evidence in the repository and current workspace environment:

- **Antigravity (Google DeepMind agentic coding assistant):** Used in this workspace to inspect the repository, verify test/build/lint pipelines, and author technical documentation ([README.md](README.md) and this file).
- **Framework-Aware Agent Instructions (`apps/web/AGENTS.md`):** Next.js `16.5.1` generated `apps/web/AGENTS.md` via its built-in `generate-agent-files.js` workflow (`experimental.agentUpgrade`), providing Next.js 16 App Router and `proxy.ts` conventions so AI coding agents do not rely on outdated training data.

> **Transparency Note:** Earlier feature commits (`3d833bc` through `b7fd4a4`) were produced with AI-assisted development, but the original chat transcripts, exact model identifiers, and prompt logs from those earlier sessions are **not stored in the repository**. Accordingly, specific historical tool names and exact past prompts are not claimed where they cannot be verified from repository artifacts.

---

## 2. Development Workflow

The Git history reflects an incremental, security-first buildout across distinct milestones:

1. `3d833bc` — Supabase database schema, RLS policies, and authentication integration
2. `e559966` — Private PDF upload with Supabase Storage
3. `be71ad5` — Document listing, signed download, and deletion APIs
4. `b3fee1e` — Page-level PDF text extraction
5. `50f53da` — Page-aware document chunking and persistence
6. `16124c7` — `pgvector` embedding schema and HNSW index
7. `f6b8a9c` — Gemini embeddings and vector similarity search
8. `404b003` — Grounded Gemini RAG chat and conversation APIs
9. `e19ce9f` — Production release hardening and configuration

Across each phase, AI assistance was paired with explicit human architectural decisions and verification:

| Area | AI-Assisted Scaffolding / Suggestions | Engineering Decisions & Manual Verification |
| :--- | :--- | :--- |
| **Project Planning & Architecture** | Drafting monorepo layout (`apps/web`, `apps/api`, `supabase/migrations`), service/repository boundaries, and DTO shapes. | Decided on a custom RAG pipeline (no LangChain/LlamaIndex) and a single PostgreSQL + `pgvector` store instead of a separate vector DB to avoid cross-store sync drift and preserve RLS. |
| **Frontend Development (`apps/web`)** | Scaffolding Next.js 16 App Router pages (`/`, `/login`, `/signup`, `/dashboard`, `/dashboard/search`, `/dashboard/chat`), shadcn/ui components, and `ApiClient`. | Enforced Next.js 16 `proxy.ts` session refresh/route guards, open-redirect sanitization (`sanitizeNextPath`), and client-side `[Source N]` citation resolution via `CitationDetailDialog`. |
| **Backend API Development (`apps/api`)** | Generating Express 5 routes, Zod request/env schemas, Pino logging setup, and error-mapping helpers. | Enforced fail-closed JWT verification (`authenticate.ts`), strict `NODE_ENV=production` startup checks (`env.ts`), DTO field stripping (`documentDto.ts`), and per-user rate limiters (`rateLimit.ts`). |
| **Supabase Schema & RLS Policies** | Drafting SQL DDL for `profiles`, `documents`, `document_versions`, `document_chunks`, `conversations`, `messages`, and storage policies. | Identified and prevented circular RLS evaluation between `documents` and `document_versions` using non-recursive `SECURITY DEFINER` helper functions (`user_owns_document`, `user_owns_document_version`, `user_owns_conversation`). |
| **PDF Processing** | Implementing `pdfjs-dist` text extraction and overlapping character chunking. | Configured `pdfjs-dist` with `useWorkerFetch: false`, `useSystemFonts: false`, and `disableFontFace: true`; added page/character/timeout bounds (`200` pages, `2M` chars, `30s`) and `%PDF-` magic-byte checks. |
| **Embedding Generation** | Writing `@google/genai` batch embedding calls and retry/timeout wrappers. | Chose `1536` dimensions (`gemini-embedding-001`) to fit `pgvector` HNSW index limits (< 2000 dims) and added explicit L2 normalization (`l2NormalizeTruncatedVector`) for truncated Matryoshka vectors. |
| **Vector Search & RAG** | Generating `match_document_chunks` SQL RPC, XML context formatting, and `ChatService` orchestration. | Enforced `SECURITY INVOKER` on `match_document_chunks`, XML-escaped untrusted PDF text/history against prompt injection, short-circuited 0-chunk queries, and added strict `[Source N]` validation (`502 CHAT_INVALID_CITATIONS`). |
| **Testing & Debugging** | Writing unit and HTTP integration test suites with Node's built-in test runner (`tsx --test`). | Designed mocked provider/repository boundaries to test auth isolation, RLS SQL invariants, chunking edge cases, citation rejection, and production config fail-fast behavior. |
| **Deployment Troubleshooting** | Diagnosing initial environment and build configuration mismatches. | Inspected Render build logs directly to resolve Windows-vs-Linux `package-lock.json` optional dependency resolution and `NODE_ENV=production` skipping `devDependencies` (detailed in Section 4). |

---

## 3. Representative Prompts

> **Note:** Original historical prompts are not stored in the repository. The examples below are **reconstructed representative prompts** that accurately reflect the implemented architecture, constraints, and commit sequence.

1. **Database & Non-Recursive RLS (Reconstructed Representative Prompt):**
   > *"Design the Supabase PostgreSQL migrations for ViralLens (`profiles`, `documents`, `document_versions`, `document_chunks`, `conversations`, `messages`) with `auth.users` profile trigger and strict per-user RLS. Avoid circular RLS recursion between `documents.current_version_id` and `document_versions.document_id` by using `SECURITY DEFINER` ownership helpers with fixed `search_path`."*

2. **PDF Extraction & Page-Aware Chunking (Reconstructed Representative Prompt):**
   > *"Implement `PdfJsExtractionService` using `pdfjs-dist/legacy/build/pdf.mjs` with worker fetch/system fonts disabled, `%PDF-` magic-byte validation, page count/char/timeout limits, and explicit error codes for password-protected or image-only PDFs. Then implement `TextChunkingService` to split page text into overlapping chunks preserving 1-based `page_number` and paragraph/sentence boundaries."*

3. **1536-Dim Gemini Embeddings & pgvector Search (Reconstructed Representative Prompt):**
   > *"Add `extensions.vector(1536)` and an HNSW cosine index to `document_chunks`, plus a `SECURITY INVOKER` `match_document_chunks` RPC scoped to `auth.uid()` and active `current_version_id`. In the API, integrate `gemini-embedding-001` at 1536 dimensions with L2 normalization, `RETRIEVAL_DOCUMENT`/`RETRIEVAL_QUERY` task types, batch retries, and resumable embedding."*

4. **Grounded RAG Chat & Citation Validation (Reconstructed Representative Prompt):**
   > *"Implement `POST /api/chat` using `gemini-3.5-flash-lite`. Wrap retrieved chunks and bounded conversation history in XML-escaped tags so PDF text is treated as untrusted data. Short-circuit with an insufficient-context message when retrieval returns 0 chunks, and strictly validate every `[Source N]` citation in the model output before persisting messages."*

5. **Deployment & Production Hardening (Reconstructed Representative Prompt):**
   > *"Add fail-fast production env validation in `apps/api/src/config/env.ts` (requiring non-wildcard `CORS_ORIGIN`, Supabase keys, and `GEMINI_API_KEY` when `NODE_ENV=production`), `TRUST_PROXY` support, and `/api/health/ready` readiness checks without leaking secrets."*

---

## 4. Example of an AI Mistake and How It Was Caught

### The Issue: Render Backend Build Failure (`package-lock.json` Platform Mismatch & `NODE_ENV=production`)

During deployment of `@virallens/api` to Render, the initial build assumption—that a standard `npm install && npm run build --workspace=@virallens/api` using the committed lockfile would work identically to local Windows development—failed.

#### What Failed
1. **Missing Linux Optional Dependencies:** The committed `package-lock.json` was generated on **Windows**. When Render's **Linux** container installed dependencies from that lockfile, required Linux platform-specific optional dependencies were missing or mismatched.
2. **Skipped `devDependencies`:** Because Render ran the build environment with `NODE_ENV=production`, `npm install` omitted `devDependencies` (such as `typescript`, `@types/node`, `@types/express`, and `tsx`), causing `npm run build --workspace=@virallens/api` (`tsc -p tsconfig.json`) to fail during TypeScript compilation.

#### Why the Initial Assumption Was Incorrect
- It was assumed that `npm install` in a cloud CI/CD environment with a committed `package-lock.json` would automatically install everything needed for `npm run build`.
- In practice, `NODE_ENV=production` suppresses `devDependencies` in `npm install`, and lockfiles generated on Windows can omit Linux-specific optional packages unless resolved on Linux or explicitly refreshed.

#### How It Was Identified
- By reading the **Render deployment build logs**, which showed compilation/dependency errors caused by missing TypeScript build tooling (`devDependencies`) and platform-specific optional package resolution errors on Linux.

#### Correction Applied & Final Working Command
The Render build command was updated to:

```bash
rm -f package-lock.json && npm install --include=dev --include=optional && npm run build --workspace=@virallens/api
```

- **Why it worked:**
  - `rm -f package-lock.json` removes the Windows-generated lockfile **only inside the ephemeral Render build container** (the committed `package-lock.json` in the Git repository remains intact).
  - `npm install --include=dev --include=optional` forces npm to install both `devDependencies` (needed for `tsc -p tsconfig.json` even when `NODE_ENV=production`) and Linux-compatible `optionalDependencies`.
  - `npm run build --workspace=@virallens/api` then compiles the TypeScript backend cleanly into `apps/api/dist/`.

---

## 5. Human Review and Validation

AI-generated code was never accepted solely on appearance; changes were verified against automated checks and manual inspection:

| Verification Gate | Command / Mechanism | Verified Result |
| :--- | :--- | :--- |
| **Backend API Tests** | `npm test` (runs `tsx --test tests/*.test.ts` in `apps/api`) | **113 passed, 0 failed** across 22 suites (covers auth, RLS SQL, PDF validation/extraction, chunking, embeddings, vector search, chat grounding/citations, rate limits, DTO sanitization, and production config). |
| **Frontend Utility Tests** | `apps\api\node_modules\.bin\tsx.cmd --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts` | **20 passed, 0 failed** across 4 suites (covers `apiClient`, `chatUtils`, `formatters`, and `workspaceNav`). |
| **TypeScript Typechecking** | `npm run typecheck` | **Passed** (`tsc -p tsconfig.json --noEmit` for `@virallens/api` and `next typegen && tsc --noEmit` for `@virallens/web`). |
| **ESLint** | `npm run lint` | **Passed** (`eslint` in `@virallens/web`; `@virallens/api` has no lint script). |
| **Production Build** | `npm run build` | **Passed** (`tsc -p tsconfig.json` for `@virallens/api` and `next build` with Next.js 16.5.1 Turbopack for `@virallens/web`). |
| **API & Deployment Verification** | `GET /api/health`, `GET /api/health/ready`, and Render/Vercel env checks | Verified non-secret readiness reporting (`supabaseConfigured`, `geminiConfigured`, `corsConfigured`), explicit `CORS_ORIGIN`, `TRUST_PROXY=1`, and fail-fast startup validation in `NODE_ENV=production`. |
| **Supabase Access Control & Isolation** | `apps/api/tests/rls.test.ts`, `auth.test.ts`, `documents.test.ts`, `search.test.ts`, `chatApi.test.ts` | Verified non-recursive RLS migration definitions, `SECURITY INVOKER` + `authenticated`-only grants on `match_document_chunks`, 401 fail-closed auth, and 404 cross-user isolation. |

---

## 6. Security Considerations

Human review focused heavily on multi-tenant isolation and secret boundaries:

- **Environment Secrets:**
  - `SUPABASE_SECRET_KEY` (service-role key) and `GEMINI_API_KEY` are strictly server-only in `apps/api` and never referenced in `apps/web` or `NEXT_PUBLIC_*` variables.
  - `.env` and `.env.local` are excluded via `.gitignore`; Pino HTTP logging (`apps/api/src/config/logger.ts`) explicitly redacts `req.headers.authorization`, `req.headers.cookie`, `*.accessToken`, and `*.apiKey`.
- **Supabase RLS & Ownership:**
  - All six `public` tables have RLS enabled (`202612100002_enable_rls_and_policies.sql`).
  - `match_document_chunks` runs as `SECURITY INVOKER` with `PUBLIC` and `anon` execute privileges revoked.
  - API repositories use `createSupabaseUserClient(accessToken)` so queries execute under the caller's JWT and PostgreSQL RLS, rather than bypassing RLS with the admin client.
- **Private PDF Storage:**
  - The `virallens-documents` bucket is configured with `public = false`, a 10 MB limit, and `application/pdf` MIME restriction (`202612110001_storage_bucket_and_policies.sql`).
  - Storage RLS policies enforce `(storage.foldername(name))[1] = auth.uid()::text`, and downloads use short-lived signed URLs (`SIGNED_URL_EXPIRES_SECONDS=60`).
- **Authenticated API Access & Cross-User Isolation:**
  - `requireAuth` (`authenticate.ts`) validates the Bearer token via `supabase.auth.getUser(accessToken)` and derives `req.auth.userId` exclusively from the verified JWT, ignoring any client-supplied `user_id`.
  - Per-user rate limiters (`express-rate-limit` keyed on `req.auth.userId`) are mounted after `authMiddleware`.
  - Public DTOs strip internal fields (`userId`, `storagePath`, `fileHash`, `errorMessage`).
  - Untrusted PDF text and prior messages are XML-escaped inside `<document_context>` and `<prior_*_message>` tags, and `[Source N]` citations are validated against retrieved chunks before persistence.

---

## 7. Lessons Learned

1. **Review AI-generated code like untrusted PRs:** AI can quickly scaffold routes, SQL, and UI components, but subtle issues—like circular RLS policies, unnormalized truncated Matryoshka vectors, or leaking internal fields in DTOs—require deliberate human review.
2. **Avoid blind trust in AI defaults:** Default framework patterns (e.g., `middleware.ts` vs Next.js 16 `proxy.ts`, or generic LangChain wrappers vs strict citation verification) often need adaptation to the exact library versions and security invariants of the project.
3. **Read deployment logs independently:** The Render build failure was only resolved by inspecting the actual Linux build logs and understanding how `NODE_ENV=production` and Windows-generated lockfiles interact with `npm install`.
4. **Verify deployment environments early:** Differences between local Windows development and Linux cloud containers (optional native dependencies, reverse-proxy `TRUST_PROXY` headers, CORS exact-origin rules, and proxy timeouts for synchronous LLM calls) should be tested against production-mode builds early.
5. **Balance speed with automated verification:** Pairing AI-assisted implementation with automated unit/integration tests (`113` API + `20` frontend tests), strict TypeScript (`npm run typecheck`), and production builds (`npm run build`) enabled fast iteration without sacrificing reliability.
