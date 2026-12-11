import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { Skeleton } from "@/components/ui/skeleton";
import { getOptionalSupabasePublicEnv } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "RAG Chat — ViralLens",
  description:
    "Ask grounded questions across your indexed PDF documents with page-level citations.",
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function ChatPageContent({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string | string[] }>;
}) {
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

  const resolvedParams = await searchParams;
  const rawDocumentId = Array.isArray(resolvedParams.documentId)
    ? resolvedParams.documentId[0]
    : resolvedParams.documentId;
  const initialDocumentId =
    typeof rawDocumentId === "string" && UUID_REGEX.test(rawDocumentId.trim())
      ? rawDocumentId.trim()
      : null;

  const fullNameRaw = user.user_metadata?.full_name;
  const fullName =
    typeof fullNameRaw === "string" && fullNameRaw.trim().length > 0
      ? fullNameRaw.trim()
      : null;

  return (
    <ChatWorkspace
      user={{
        id: user.id,
        email: user.email ?? "",
        fullName,
      }}
      initialDocumentId={initialDocumentId}
    />
  );
}

function ChatFallback() {
  return (
    <div className="flex min-h-screen bg-zinc-950 text-zinc-100">
      <div className="hidden w-72 shrink-0 border-r border-zinc-800/80 p-5 lg:block">
        <Skeleton className="h-9 w-40 bg-zinc-900" />
        <Skeleton className="mt-8 h-10 w-full bg-zinc-900" />
        <Skeleton className="mt-2 h-10 w-full bg-zinc-900" />
      </div>
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-6 py-8">
        <Skeleton className="h-9 w-56 bg-zinc-900" />
        <Skeleton className="h-[540px] w-full rounded-2xl bg-zinc-900/70" />
      </div>
    </div>
  );
}

export default function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ documentId?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<ChatFallback />}>
      <ChatPageContent searchParams={searchParams} />
    </Suspense>
  );
}
