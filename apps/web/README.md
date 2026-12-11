# ViralLens Web Frontend (`@virallens/web`)

Next.js 16 App Router frontend for ViralLens, built with React 19, TypeScript, Tailwind CSS v4, shadcn/ui primitives, and `@supabase/ssr`.

## Routes

- `/` — Public landing page
- `/signup` & `/login` — Supabase Auth forms
- `/auth/callback` — Server-side auth code/OTP exchange handler
- `/dashboard` — Protected Document Workspace (PDF upload, extraction, Gemini embedding trigger, signed download, delete)
- `/dashboard/search` — Protected Vector Search Workspace (pgvector semantic chunk retrieval, page numbers, similarity scores)
- `/dashboard/chat` — Protected RAG Chat Workspace (conversation history, workspace/document scope, `[Source N]` citation inspection)

## Environment Variables (`apps/web/.env.local`)

Copy the `NEXT_PUBLIC_*` section from the root [`.env.example`](../../.env.example):

```env
NEXT_PUBLIC_API_URL=http://localhost:5000
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-or-anon-key
```

> Never put `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `GEMINI_API_KEY` in `apps/web/.env.local` or any `NEXT_PUBLIC_*` variable.
> When `NODE_ENV=production`, `NEXT_PUBLIC_API_URL` is required for API requests (it does not silently fall back to `localhost`).

## Development & Verification

Run from the **repository root**:

```bash
# Start both web (localhost:3000) and api (localhost:5000)
npm run dev

# Start web only
npm run dev:web

# TypeScript check, ESLint, and production build
npm run typecheck --workspace=@virallens/web
npm run lint --workspace=@virallens/web
npm run build --workspace=@virallens/web
```

Run frontend unit tests (not included in root `npm test`):

- **Windows PowerShell (from repo root):**
  ```powershell
  apps\api\node_modules\.bin\tsx.cmd --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts
  ```
- **macOS / Linux (from repo root):**
  ```bash
  ./apps/api/node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json --test apps/web/tests/*.test.ts
  ```

## Deployment Notes

- Configure **Site URL** and `<FRONTEND_ORIGIN>/auth/callback` in Supabase Auth Redirect URLs.
- Behind a reverse proxy, preserve the public `Host` header so `/auth/callback` redirects to the deployed public origin.
- Start the production build from the root or `apps/web`: `npm run start --workspace=@virallens/web`.
