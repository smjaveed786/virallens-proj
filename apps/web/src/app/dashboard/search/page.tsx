import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { SearchWorkspace } from "@/components/search/SearchWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { getOptionalSupabasePublicEnv } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Vector Search — ViralLens",
  description:
    "Run semantic pgvector search across your indexed PDF documents and inspect page-level passages.",
};

async function SearchPageContent() {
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
    <SearchWorkspace
      user={{
        id: user.id,
        email: user.email ?? "",
        fullName,
      }}
    />
  );
}

function SearchFallback() {
  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <div className="hidden w-72 shrink-0 border-r border-zinc-800/80 p-5 lg:block">
        <Skeleton className="h-9 w-40 bg-zinc-900" />
        <Skeleton className="mt-8 h-10 w-full bg-zinc-900" />
        <Skeleton className="mt-2 h-10 w-full bg-zinc-900" />
        <Skeleton className="mt-2 h-10 w-full bg-zinc-900" />
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-6 py-8">
        <Skeleton className="h-9 w-56 bg-zinc-900" />
        <Skeleton className="h-44 w-full rounded-2xl bg-zinc-900/70" />
      </div>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense fallback={<SearchFallback />}>
      <SearchPageContent />
    </Suspense>
  );
}
