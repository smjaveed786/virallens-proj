# ViralLens

Full-stack AI Document Intelligence platform built as an npm monorepo with Next.js App Router (`apps/web`), Express + TypeScript (`apps/api`), and Supabase (PostgreSQL, Row Level Security, and Auth).

## Architecture

- `apps/web` (`@virallens/web`) — Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, `@supabase/ssr`
- `apps/api` (`@virallens/api`) — Express 5, strict TypeScript, Helmet, CORS, Pino logging, Zod validation, `@supabase/supabase-js`
- `supabase/migrations/` — PostgreSQL schema migrations and strict ownership-based RLS policies

## Prerequisites

- Node.js `>= 20` (tested on `v22.20.0`)
- npm `>= 10`
- A Supabase project

## Setup

1. **Install dependencies** from the repository root:

   ```bash
   npm install
   ```

2. **Apply database migrations** in your Supabase project (via Supabase Dashboard SQL Editor or Supabase CLI), in order:

   - `supabase/migrations/202612100001_initial_schema.sql`
   - `supabase/migrations/202612100002_enable_rls_and_policies.sql`

   These create `profiles`, `documents`, `document_versions`, `document_chunks`, `conversations`, and `messages` with UUID primary keys, foreign keys, timestamps, indexes, constraints, and ownership-based RLS policies.

3. **Configure environment variables** (using `.env.example` as reference):

   - Create `apps/api/.env` (or root `.env`):
     ```env
     NODE_ENV=development
     PORT=5000
     CORS_ORIGIN=http://localhost:3000
     LOG_LEVEL=info
     JSON_BODY_LIMIT=1mb
     SUPABASE_URL=https://your-project-ref.supabase.co
     SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
     SUPABASE_SECRET_KEY=your-supabase-secret-key
     ```
   - Create `apps/web/.env.local`:
     ```env
     NEXT_PUBLIC_API_URL=http://localhost:5000
     NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
     NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
     ```

   > **Security note:** Never place `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) in `apps/web/.env.local` or any `NEXT_PUBLIC_*` variable.

## Development & Verification

- **Run both frontend and backend together**:
  ```bash
  npm run dev
  ```
  - Frontend: `http://localhost:3000`
  - Backend: `http://localhost:5000` (`GET /api/health`)

- **Run TypeScript checks across all workspaces**:
  ```bash
  npm run typecheck
  ```

- **Run ESLint**:
  ```bash
  npm run lint
  ```

- **Run backend auth & authorization tests**:
  ```bash
  npm test
  ```

- **Build all workspaces for production**:
  ```bash
  npm run build
  ```

## Phase 2 Auth Endpoints & Routes

### Frontend (`apps/web`)
- `/` — Landing page
- `/signup` — Account registration with validation and Supabase Auth
- `/login` — Email/password login with validation and error feedback
- `/auth/callback` — PKCE / email confirmation callback route
- `/dashboard` — Protected workspace placeholder (redirects to `/login` when unauthenticated)

### Backend (`apps/api`)
- `GET /api/health` — Public health check
- `GET /api/auth/me` — Protected endpoint returning the user identity derived strictly from the verified Supabase Bearer JWT
- `GET /api/profile` — Protected endpoint fetching the authenticated user's profile under RLS
- `PATCH /api/profile` — Protected endpoint updating the authenticated user's `fullName` under RLS

## Document Processing & Gemini Embeddings (Phases 3–5)

- Backend embedding generation uses Google's official `@google/genai` SDK with `gemini-embedding-001` (`outputDimensionality: 1536`, `RETRIEVAL_DOCUMENT` for chunks, `RETRIEVAL_QUERY` for search queries, and L2 normalization for 1536-dim truncated vectors) stored in `public.document_chunks.embedding` (`extensions.vector(1536)` with HNSW cosine index).
- Additional backend environment variables (see `.env.example`):
  ```env
  GEMINI_API_KEY=your-gemini-api-key
  GEMINI_EMBEDDING_MODEL=gemini-embedding-001
  GEMINI_EMBEDDING_DIMENSIONS=1536
  GEMINI_EMBEDDING_BATCH_SIZE=50
  GEMINI_EMBEDDING_TIMEOUT_MS=30000
  ```
- `POST /api/documents/:id/embed` — Protected endpoint generating and persisting chunk embeddings for the verified document owner and version (`versionId`, `regenerate`, `batchSize`).
- `POST /api/search` — Protected pgvector cosine similarity search endpoint (`{ query, topK, documentId?, versionId? }`), embedding queries with `RETRIEVAL_QUERY` and enforcing RLS + active-version isolation via `public.match_document_chunks`.
