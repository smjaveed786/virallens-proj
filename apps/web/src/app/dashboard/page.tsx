import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ApiAuthVerifier } from "@/components/ApiAuthVerifier";
import { BrandLogo } from "@/components/BrandLogo";
import { LogoutButton } from "@/components/LogoutButton";
import { getOptionalSupabasePublicEnv } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Dashboard — ViralLens",
  description: "Authenticated ViralLens workspace placeholder.",
};

async function DashboardContent() {
  if (!getOptionalSupabasePublicEnv()) {
    redirect("/login?error=supabase_not_configured");
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect("/login");
  }

  const fullNameRaw = user.user_metadata?.full_name;
  const fullName =
    typeof fullNameRaw === "string" && fullNameRaw.trim().length > 0
      ? fullNameRaw.trim()
      : null;

  return (
    <>
      <header className="relative z-10 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <BrandLogo />
          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-xs text-zinc-400 sm:inline">
              {user.email}
            </span>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-6 py-12">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              Authenticated Workspace
            </p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white">
              Welcome{fullName ? `, ${fullName}` : ""}
            </h1>
            <p className="mt-1 text-sm text-zinc-400">
              Your Supabase session is verified. Document upload and RAG workflows
              will be added in upcoming phases.
            </p>
          </div>
          <span className="inline-flex w-fit items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Session Active
          </span>
        </div>

        <section className="mt-8 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
              Identity
            </span>
            <h2 className="mt-2 text-base font-medium text-white">
              Verified Account
            </h2>
            <dl className="mt-3 space-y-1.5 text-xs text-zinc-400">
              <div>
                <dt className="text-zinc-500">Email</dt>
                <dd className="font-mono text-zinc-200">{user.email}</dd>
              </div>
              <div>
                <dt className="text-zinc-500">User ID</dt>
                <dd className="truncate font-mono text-zinc-300">{user.id}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Documents
              </span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                Phase 3
              </span>
            </div>
            <h2 className="mt-2 text-base font-medium text-zinc-200">
              PDF Ingestion Library
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Placeholder for uploading PDFs, managing document versions, and
              viewing extracted page chunks.
            </p>
          </div>

          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Intelligence
              </span>
              <span className="rounded-full bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                Phase 4
              </span>
            </div>
            <h2 className="mt-2 text-base font-medium text-zinc-200">
              Grounded RAG Q&amp;A
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
              Placeholder for multi-turn document conversations with verifiable
              page-level citations.
            </p>
          </div>
        </section>

        <section className="mt-6">
          <ApiAuthVerifier />
        </section>
      </main>
    </>
  );
}

function DashboardFallback() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="h-8 w-64 animate-pulse rounded-lg bg-zinc-900" />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="h-36 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/50" />
        <div className="h-36 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/50" />
        <div className="h-36 animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/50" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-gradient-to-b from-indigo-500/15 via-violet-500/5 to-transparent blur-3xl"
      />
      <Suspense fallback={<DashboardFallback />}>
        <DashboardContent />
      </Suspense>
    </div>
  );
}
