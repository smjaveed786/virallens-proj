"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle } from "lucide-react";
import { DocumentLibrary } from "@/components/workspace/DocumentLibrary";
import { PdfUploadCard } from "@/components/workspace/PdfUploadCard";
import {
  WorkspaceShell,
  type WorkspaceUser,
} from "@/components/workspace/WorkspaceShell";
import { Button } from "@/components/ui/button";

interface DocumentsWorkspaceProps {
  user: WorkspaceUser;
}

/**
 * Protected document workspace integrating PDF upload, text extraction/embedding,
 * signed download links, and deletion under the authenticated user's session.
 */
export function DocumentsWorkspace({ user }: DocumentsWorkspaceProps) {
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [totalDocuments, setTotalDocuments] = useState<number | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  function handleRequestUpload() {
    uploadInputRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
    uploadInputRef.current?.click();
  }

  return (
    <WorkspaceShell user={user} totalDocuments={totalDocuments}>
      <div className="space-y-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              Document Workspace
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              Knowledge Library
            </h1>
            <p className="mt-1 text-sm text-zinc-400">
              Upload PDFs, extract page-level text, and index Gemini embeddings
              for grounded intelligence.
            </p>
          </div>
        </div>

        {sessionExpired ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-amber-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium text-white">
                  Your session has expired
                </p>
                <p className="mt-0.5 text-amber-200/90">
                  Sign in again to continue uploading, processing, or
                  downloading documents.
                </p>
              </div>
            </div>
            <Button
              asChild
              size="sm"
              className="w-fit bg-amber-500 text-zinc-950 hover:bg-amber-400"
            >
              <Link href="/login?next=/dashboard">Sign in again</Link>
            </Button>
          </div>
        ) : null}

        <PdfUploadCard
          fileInputRef={uploadInputRef}
          onUploadSuccess={() => {
            setSessionExpired(false);
            setRefreshSignal((s) => s + 1);
          }}
          onUnauthorized={() => setSessionExpired(true)}
        />

        <DocumentLibrary
          refreshSignal={refreshSignal}
          onRequestUpload={handleRequestUpload}
          onTotalChange={setTotalDocuments}
          onUnauthorized={() => setSessionExpired(true)}
        />
      </div>
    </WorkspaceShell>
  );
}
