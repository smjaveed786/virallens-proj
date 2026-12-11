import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { DocumentsWorkspace } from "@/components/workspace/DocumentsWorkspace";
import { getOptionalSupabasePublicEnv } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Workspace — ViralLens",
  description:
    "Authenticated ViralLens document workspace for uploading, indexing, and managing PDFs.",
};

async function DashboardContent() {
  await connection();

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
    <DocumentsWorkspace
      user={{
        id: user.id,
        email: user.email ?? "",
        fullName,
      }}
    />
  );
}

function DashboardFallback() {
  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <div className="hidden w-72 shrink-0 border-r border-zinc-800/80 p-5 lg:block">
        <Skeleton className="h-9 w-40 bg-zinc-900" />
        <Skeleton className="mt-8 h-10 w-full bg-zinc-900" />
        <Skeleton className="mt-2 h-10 w-full bg-zinc-900" />
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-8">
        <Skeleton className="h-9 w-64 bg-zinc-900" />
        <Skeleton className="h-52 w-full rounded-xl bg-zinc-900/70" />
        <Skeleton className="h-64 w-full rounded-xl bg-zinc-900/70" />
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<DashboardFallback />}>
      <DashboardContent />
    </Suspense>
  );
}
