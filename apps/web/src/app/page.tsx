import Link from "next/link";
import { BrandLogo } from "@/components/BrandLogo";

const architecturePillars = [
  {
    label: "Frontend",
    title: "Next.js App Router",
    detail: "TypeScript, Tailwind CSS, and Supabase SSR auth on localhost:3000.",
    status: "Active",
  },
  {
    label: "Backend",
    title: "Express + TypeScript",
    detail: "Strict modular API with Helmet, CORS, and JWT verification on :5000.",
    status: "Active",
  },
  {
    label: "Next Phases",
    title: "PDF Ingestion & RAG",
    detail: "Document upload, vector indexing, and grounded AI Q&A coming next.",
    status: "Planned",
  },
] as const;

export default function Home() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-gradient-to-b from-indigo-500/15 via-violet-500/5 to-transparent blur-3xl"
      />

      <header className="relative z-10 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <BrandLogo />

          <nav className="flex items-center gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300 md:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Phase 2 Auth &amp; DB
            </span>
            <Link
              href="/login"
              className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-400"
            >
              Get started
            </Link>
          </nav>
        </div>
      </header>

      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16 sm:py-24">
        <div className="max-w-3xl space-y-6">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
            AI Document Intelligence Platform
          </p>
          <h1 className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            Turn dense documents into clear, verifiable intelligence.
          </h1>
          <p className="text-base leading-relaxed text-zinc-400 sm:text-lg">
            ViralLens is a full-stack AI document intelligence platform built on
            a modular Next.js and Express TypeScript monorepo with Supabase
            authentication, row-level security, and protected API endpoints.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/signup"
              className="rounded-lg bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-400"
            >
              Create account
            </Link>
            <Link
              href="/dashboard"
              className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-zinc-700 hover:bg-zinc-900"
            >
              Open dashboard
            </Link>
          </div>
        </div>

        <section
          aria-label="Architecture overview"
          className="mt-12 grid gap-4 sm:grid-cols-3"
        >
          {architecturePillars.map((pillar) => (
            <div
              key={pillar.label}
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 transition-colors hover:border-zinc-700"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                  {pillar.label}
                </span>
                <span
                  className={
                    pillar.status === "Active"
                      ? "rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
                      : "rounded-full bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-400"
                  }
                >
                  {pillar.status}
                </span>
              </div>
              <h2 className="mt-3 text-base font-medium text-white">
                {pillar.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
                {pillar.detail}
              </p>
            </div>
          ))}
        </section>

        <section
          aria-label="Local service endpoints"
          className="mt-8 rounded-xl border border-zinc-800/90 bg-zinc-900/40 p-5"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-medium text-zinc-200">
                Local Development Services
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Start both apps from the repository root with{" "}
                <code className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-zinc-200">
                  npm run dev
                </code>
                .
              </p>
            </div>
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              <span className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-zinc-300">
                Web: http://localhost:3000
              </span>
              <span className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-indigo-300">
                API: GET http://localhost:5000/api/health
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-zinc-800/80">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-5 text-xs text-zinc-500">
          <span>ViralLens &mdash; AI Document Intelligence</span>
          <span className="font-mono">apps/web &bull; apps/api</span>
        </div>
      </footer>
    </div>
  );
}
