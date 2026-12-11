"use client";

import Link from "next/link";
import {
  AlertCircle,
  Check,
  ChevronDown,
  FileText,
  Layers,
  Loader2,
  Lock,
  Plus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DocumentListItem } from "@/types/documents";

interface DocumentScopeBarProps {
  readyDocuments: DocumentListItem[];
  selectedDocumentId: string | null;
  isLocked: boolean;
  lockedDocumentId: string | null;
  fallbackDocumentTitle?: string | null;
  isLoadingDocuments: boolean;
  documentsError: string | null;
  requestedMissingDocNotice?: string | null;
  disabled?: boolean;
  onSelectDocument: (documentId: string | null) => void;
  onNewChatForScopeChange: () => void;
  onRetryDocuments: () => void;
}

/**
 * Displays and controls the RAG retrieval scope (workspace-wide or single Ready document),
 * locking once a conversation begins to match backend scope immutability.
 */
export function DocumentScopeBar({
  readyDocuments,
  selectedDocumentId,
  isLocked,
  lockedDocumentId,
  fallbackDocumentTitle,
  isLoadingDocuments,
  documentsError,
  requestedMissingDocNotice,
  disabled = false,
  onSelectDocument,
  onNewChatForScopeChange,
  onRetryDocuments,
}: DocumentScopeBarProps) {
  const effectiveDocId = isLocked ? lockedDocumentId : selectedDocumentId;
  const matchedDoc = effectiveDocId
    ? readyDocuments.find((doc) => doc.id === effectiveDocId)
    : undefined;

  const activeScopeLabel = effectiveDocId
    ? (matchedDoc?.title ?? fallbackDocumentTitle ?? "Scoped Document")
    : "All Ready Documents";

  return (
    <div className="space-y-2 border-b border-zinc-800/80 bg-zinc-950/70 px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
            Scope
          </span>

          {isLocked ? (
            <Badge
              variant="outline"
              className="max-w-full gap-1.5 border-indigo-500/30 bg-indigo-500/10 py-1 font-normal text-indigo-200"
            >
              <Lock className="size-3 shrink-0 text-indigo-400" aria-hidden="true" />
              <span className="truncate">{activeScopeLabel}</span>
            </Badge>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled || isLoadingDocuments}
                  aria-label="Select document scope"
                  className="max-w-full border-zinc-800 bg-zinc-900/80 text-zinc-100 hover:bg-zinc-900"
                >
                  {isLoadingDocuments ? (
                    <Loader2
                      className="size-3.5 animate-spin text-zinc-400"
                      aria-hidden="true"
                    />
                  ) : effectiveDocId ? (
                    <FileText
                      className="size-3.5 shrink-0 text-indigo-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <Layers
                      className="size-3.5 shrink-0 text-indigo-400"
                      aria-hidden="true"
                    />
                  )}
                  <span className="max-w-[210px] truncate sm:max-w-xs">
                    {activeScopeLabel}
                  </span>
                  <ChevronDown
                    className="size-3.5 shrink-0 text-zinc-400"
                    aria-hidden="true"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="w-72 border-zinc-800 bg-zinc-950 text-zinc-100"
              >
                <DropdownMenuItem onSelect={() => onSelectDocument(null)}>
                  <Layers className="size-4 text-indigo-400" aria-hidden="true" />
                  <span className="flex-1 truncate">All Ready Documents</span>
                  {selectedDocumentId === null ? (
                    <Check className="size-4 text-indigo-400" aria-hidden="true" />
                  ) : null}
                </DropdownMenuItem>

                {readyDocuments.length > 0 ? (
                  <DropdownMenuSeparator className="bg-zinc-800" />
                ) : null}

                {readyDocuments.map((doc) => (
                  <DropdownMenuItem
                    key={doc.id}
                    onSelect={() => onSelectDocument(doc.id)}
                  >
                    <FileText
                      className="size-4 shrink-0 text-zinc-400"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-zinc-100">
                        {doc.title}
                      </p>
                      <p className="truncate font-mono text-[10px] text-zinc-500">
                        {doc.fileName}
                      </p>
                    </div>
                    {selectedDocumentId === doc.id ? (
                      <Check
                        className="size-4 shrink-0 text-indigo-400"
                        aria-hidden="true"
                      />
                    ) : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {isLocked ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={onNewChatForScopeChange}
            className="text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New chat to switch scope
          </Button>
        ) : null}
      </div>

      {documentsError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-200">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0 text-red-400" aria-hidden="true" />
            <span>{documentsError}</span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onRetryDocuments}
            className="text-red-100 hover:bg-red-500/20"
          >
            Retry
          </Button>
        </div>
      ) : null}

      {requestedMissingDocNotice ? (
        <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
          <AlertCircle className="size-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <span>{requestedMissingDocNotice}</span>
        </div>
      ) : null}

      {!isLoadingDocuments && !documentsError && readyDocuments.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
          <span>
            No Ready documents indexed yet. Upload and process a PDF before asking grounded questions.
          </span>
          <Button
            asChild
            variant="outline"
            size="xs"
            className="border-indigo-500/40 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20"
          >
            <Link href="/dashboard">Go to Document Library</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
