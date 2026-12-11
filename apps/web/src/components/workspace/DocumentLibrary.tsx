"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  MessageSquareText,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  Trash2,
  UploadCloud,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ApiError, apiClient } from "@/lib/api/client";
import { formatDocumentDate, formatFileSize } from "@/lib/formatters";
import { buildDocumentChatHref } from "@/lib/workspaceNav";
import type { PaginationMeta } from "@/types/api";
import type { DocumentListItem } from "@/types/documents";

const DOCUMENTS_PAGE_LIMIT = 20;

type ProcessingPhase = "extracting" | "embedding" | "failed" | "indexed";

interface DocumentProcessState {
  phase: ProcessingPhase;
  message?: string;
}

interface DocumentLibraryProps {
  refreshSignal: number;
  onRequestUpload: () => void;
  onTotalChange?: (total: number) => void;
  onUnauthorized?: () => void;
}

function getStatusBadge(
  doc: DocumentListItem,
  processState?: DocumentProcessState,
): {
  label: "Pending" | "Processing" | "Extracting" | "Embedding" | "Ready" | "Failed";
  variantClass: string;
  spinning: boolean;
} {
  if (processState?.phase === "extracting") {
    return {
      label: "Extracting",
      variantClass: "border-indigo-500/40 bg-indigo-500/15 text-indigo-200",
      spinning: true,
    };
  }
  if (processState?.phase === "embedding") {
    return {
      label: "Embedding",
      variantClass: "border-violet-500/40 bg-violet-500/15 text-violet-200",
      spinning: true,
    };
  }
  if (processState?.phase === "failed") {
    return {
      label: "Failed",
      variantClass: "border-red-500/40 bg-red-500/15 text-red-200",
      spinning: false,
    };
  }

  switch (doc.status) {
    case "pending":
      return {
        label: "Pending",
        variantClass: "border-amber-500/30 bg-amber-500/10 text-amber-200",
        spinning: false,
      };
    case "processing":
      return {
        label: "Processing",
        variantClass: "border-indigo-500/40 bg-indigo-500/15 text-indigo-200",
        spinning: false,
      };
    case "ready":
      return {
        label: "Ready",
        variantClass: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
        spinning: false,
      };
    case "failed":
      return {
        label: "Failed",
        variantClass: "border-red-500/40 bg-red-500/15 text-red-200",
        spinning: false,
      };
  }
}

function StatusIcon({
  label,
  spinning,
}: {
  label: "Pending" | "Processing" | "Extracting" | "Embedding" | "Ready" | "Failed";
  spinning: boolean;
}) {
  if (spinning) {
    return <Loader2 className="size-3 animate-spin" aria-hidden="true" />;
  }
  switch (label) {
    case "Pending":
      return <Clock className="size-3" aria-hidden="true" />;
    case "Ready":
      return <CheckCircle2 className="size-3" aria-hidden="true" />;
    case "Failed":
      return <AlertCircle className="size-3" aria-hidden="true" />;
    default:
      return <Sparkles className="size-3" aria-hidden="true" />;
  }
}

/**
 * Paginated authenticated document library supporting PDF extraction, Gemini embedding,
 * signed download URLs, and confirmed deletion.
 */
export function DocumentLibrary({
  refreshSignal,
  onRequestUpload,
  onTotalChange,
  onUnauthorized,
}: DocumentLibraryProps) {
  const [page, setPage] = useState(1);
  const [localReloadTick, setLocalReloadTick] = useState(0);
  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  const [processStates, setProcessStates] = useState<
    Record<string, DocumentProcessState>
  >({});
  const inFlightProcessIds = useRef<Set<string>>(new Set());

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentListItem | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const onTotalChangeRef = useRef(onTotalChange);
  const onUnauthorizedRef = useRef(onUnauthorized);

  useEffect(() => {
    onTotalChangeRef.current = onTotalChange;
    onUnauthorizedRef.current = onUnauthorized;
  }, [onTotalChange, onUnauthorized]);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchDocuments() {
      setIsLoading(true);
      setLoadError(null);

      try {
        const result = await apiClient.listDocuments(
          { page, limit: DOCUMENTS_PAGE_LIMIT },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setDocuments(result.documents);
        setPagination(result.pagination);
        onTotalChangeRef.current?.(result.pagination.total);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        if (err instanceof ApiError) {
          if (err.isUnauthorized) {
            onUnauthorizedRef.current?.();
          }
          setLoadError(err.message);
        } else {
          setLoadError("Unable to load your documents right now.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    }

    void fetchDocuments();

    return () => {
      controller.abort();
    };
  }, [page, refreshSignal, localReloadTick]);

  function triggerReload() {
    setLocalReloadTick((tick) => tick + 1);
  }

  async function handleProcessDocument(doc: DocumentListItem) {
    if (inFlightProcessIds.current.has(doc.id)) {
      return;
    }

    inFlightProcessIds.current.add(doc.id);
    setActionFeedback(null);
    setProcessStates((prev) => ({
      ...prev,
      [doc.id]: { phase: "extracting" },
    }));

    try {
      const extractResult = await apiClient.extractDocument(doc.id);

      setProcessStates((prev) => ({
        ...prev,
        [doc.id]: { phase: "embedding" },
      }));

      const embedResult = await apiClient.embedDocument(doc.id, {
        versionId: extractResult.versionId,
      });

      setProcessStates((prev) => ({
        ...prev,
        [doc.id]: {
          phase: "indexed",
          message: `Indexed ${embedResult.totalChunks} chunk${embedResult.totalChunks === 1 ? "" : "s"} across ${extractResult.extraction.totalPages} page${extractResult.extraction.totalPages === 1 ? "" : "s"}.`,
        },
      }));
      triggerReload();
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        onUnauthorized?.();
      }
      const safeMessage =
        err instanceof ApiError
          ? err.message
          : "Document processing failed. Please try again.";

      setProcessStates((prev) => ({
        ...prev,
        [doc.id]: {
          phase: "failed",
          message: safeMessage,
        },
      }));
      triggerReload();
    } finally {
      inFlightProcessIds.current.delete(doc.id);
    }
  }

  async function handleDownloadDocument(doc: DocumentListItem) {
    if (downloadingId === doc.id) {
      return;
    }

    setDownloadingId(doc.id);
    setActionFeedback(null);

    try {
      const result = await apiClient.getDocumentDownloadUrl(doc.id);
      const anchor = document.createElement("a");
      anchor.href = result.signedUrl;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.download = result.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        onUnauthorized?.();
      }
      setActionFeedback({
        type: "error",
        message:
          err instanceof ApiError
            ? err.message
            : "Failed to generate download link.",
      });
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) {
      return;
    }

    const target = deleteTarget;
    setIsDeleting(true);
    setActionFeedback(null);

    try {
      await apiClient.deleteDocument(target.id);
      setDeleteTarget(null);
      setProcessStates((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });

      if (documents.length === 1 && page > 1) {
        setPage((current) => Math.max(1, current - 1));
      } else {
        triggerReload();
      }
    } catch (err) {
      if (err instanceof ApiError && err.isUnauthorized) {
        onUnauthorized?.();
      }
      setDeleteTarget(null);
      setActionFeedback({
        type: "error",
        message:
          err instanceof ApiError
            ? err.message
            : "Failed to delete document. Please try again.",
      });
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <Card className="border-zinc-800/90 bg-zinc-900/60 ring-zinc-800">
        <CardHeader className="border-b border-zinc-800/80">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base text-white">
                Document Library
              </CardTitle>
              <CardDescription className="text-zinc-400">
                Manage uploaded PDFs, run text extraction &amp; Gemini
                embeddings, or download securely.
              </CardDescription>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoading}
              onClick={triggerReload}
              className="border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-900"
            >
              <RefreshCw
                className={`size-3.5 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          {actionFeedback ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <span>{actionFeedback.message}</span>
            </div>
          ) : null}

          {isLoading ? (
            <div className="space-y-3" aria-label="Loading documents">
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="flex flex-col gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-52 bg-zinc-800" />
                    <Skeleton className="h-3 w-72 bg-zinc-800/80" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-6 w-20 rounded-full bg-zinc-800" />
                    <Skeleton className="h-8 w-24 rounded-lg bg-zinc-800" />
                  </div>
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="flex flex-col items-center justify-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 px-6 py-10 text-center"
            >
              <AlertCircle
                className="size-8 text-red-400"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-medium text-white">
                  Could not load documents
                </p>
                <p className="text-xs text-red-200/90">{loadError}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={triggerReload}
                className="border-red-500/40 bg-red-500/10 text-red-100 hover:bg-red-500/20"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Try again
              </Button>
            </div>
          ) : documents.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/40 px-6 py-12 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-indigo-400">
                <FolderOpen className="size-6" aria-hidden="true" />
              </div>
              <div className="max-w-sm space-y-1">
                <p className="text-sm font-medium text-white">
                  No documents uploaded yet
                </p>
                <p className="text-xs leading-relaxed text-zinc-400">
                  Upload a PDF above to store it privately, extract page-level
                  text, and generate vector embeddings.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={onRequestUpload}
                className="bg-indigo-500 text-white hover:bg-indigo-400"
              >
                <UploadCloud className="size-4" aria-hidden="true" />
                Upload PDF
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {documents.map((doc) => {
                const procState = processStates[doc.id];
                const badge = getStatusBadge(doc, procState);
                const isProcessingLocally =
                  procState?.phase === "extracting" ||
                  procState?.phase === "embedding";
                const isEligibleForPrimaryProcess =
                  doc.status === "pending" ||
                  doc.status === "processing" ||
                  doc.status === "failed" ||
                  procState?.phase === "failed";
                const isReadyForChat =
                  doc.status === "ready" &&
                  !isProcessingLocally &&
                  procState?.phase !== "failed";
                const chatHref = buildDocumentChatHref(doc.id);
                const isDownloading = downloadingId === doc.id;

                return (
                  <div
                    key={doc.id}
                    className="rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-4 transition-colors hover:border-zinc-700"
                  >
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-indigo-500/25 bg-indigo-500/10 text-indigo-300">
                          <FileText className="size-4" aria-hidden="true" />
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate text-sm font-medium text-white">
                              {doc.title}
                            </h3>
                            <Badge
                              variant="outline"
                              className={`gap-1 font-mono text-[11px] ${badge.variantClass}`}
                            >
                              <StatusIcon
                                label={badge.label}
                                spinning={badge.spinning}
                              />
                              {badge.label}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                            <span className="max-w-[240px] truncate font-mono text-zinc-300">
                              {doc.fileName}
                            </span>
                            <span>{formatFileSize(doc.fileSizeBytes)}</span>
                            {doc.currentVersion?.pageCount !== null &&
                            doc.currentVersion?.pageCount !== undefined ? (
                              <span>
                                {doc.currentVersion.pageCount}{" "}
                                {doc.currentVersion.pageCount === 1
                                  ? "page"
                                  : "pages"}
                              </span>
                            ) : null}
                            <span>
                              Uploaded {formatDocumentDate(doc.createdAt)}
                            </span>
                          </div>

                          {procState?.phase === "failed" &&
                          procState.message ? (
                            <p className="text-xs text-red-300">
                              {procState.message}
                            </p>
                          ) : null}

                          {procState?.phase === "indexed" &&
                          procState.message ? (
                            <p className="text-xs text-emerald-300">
                              {procState.message}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                        {isReadyForChat ? (
                          <Button
                            asChild
                            size="sm"
                            className="bg-indigo-500 text-white hover:bg-indigo-400"
                          >
                            <Link
                              href={chatHref}
                              aria-label={`Ask AI about ${doc.title}`}
                            >
                              <MessageSquareText
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              Ask AI
                            </Link>
                          </Button>
                        ) : null}

                        {isEligibleForPrimaryProcess || isProcessingLocally ? (
                          <Button
                            type="button"
                            size="sm"
                            disabled={isProcessingLocally}
                            onClick={() => void handleProcessDocument(doc)}
                            className="bg-indigo-500 text-white hover:bg-indigo-400"
                          >
                            {isProcessingLocally ? (
                              <>
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                                {badge.label}...
                              </>
                            ) : (
                              <>
                                <Sparkles
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                Process
                              </>
                            )}
                          </Button>
                        ) : null}

                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isDownloading}
                              onClick={() => void handleDownloadDocument(doc)}
                              aria-label={`Download ${doc.title}`}
                              className="border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                            >
                              {isDownloading ? (
                                <Loader2
                                  className="size-3.5 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Download
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="hidden sm:inline">Download</span>
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            Generate temporary signed PDF link
                          </TooltipContent>
                        </Tooltip>

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`More actions for ${doc.title}`}
                              className="text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                            >
                              <MoreHorizontal
                                className="size-4"
                                aria-hidden="true"
                              />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="w-48 border-zinc-800 bg-zinc-950 text-zinc-100"
                          >
                            {isReadyForChat ? (
                              <DropdownMenuItem asChild>
                                <Link href={chatHref}>
                                  <MessageSquareText
                                    className="size-4 text-indigo-400"
                                    aria-hidden="true"
                                  />
                                  Chat with document
                                </Link>
                              </DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem
                              disabled={isProcessingLocally}
                              onSelect={() => void handleProcessDocument(doc)}
                            >
                              <Sparkles
                                className="size-4 text-indigo-400"
                                aria-hidden="true"
                              />
                              {doc.status === "ready"
                                ? "Re-run extraction & embed"
                                : "Process document"}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={isDownloading}
                              onSelect={() => void handleDownloadDocument(doc)}
                            >
                              <Download
                                className="size-4 text-zinc-400"
                                aria-hidden="true"
                              />
                              Download PDF
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-zinc-800" />
                            <DropdownMenuItem
                              variant="destructive"
                              disabled={isProcessingLocally}
                              onSelect={() => setDeleteTarget(doc)}
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                              Delete document
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {pagination && pagination.totalPages > 1 ? (
            <div className="flex flex-col items-center justify-between gap-3 border-t border-zinc-800/80 pt-4 sm:flex-row">
              <p className="font-mono text-xs text-zinc-400">
                Page {pagination.page} of {pagination.totalPages} &bull;{" "}
                {pagination.total} total
              </p>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!pagination.hasPreviousPage || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-900"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!pagination.hasNextPage || isLoading}
                  onClick={() => setPage((p) => p + 1)}
                  className="border-zinc-800 bg-zinc-950 text-zinc-200 hover:bg-zinc-900"
                >
                  Next
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open: boolean) => {
          if (!open && !isDeleting) {
            setDeleteTarget(null);
          }
        }}
      >
        <AlertDialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete document?</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              This will permanently remove{" "}
              <span className="font-medium text-zinc-200">
                {deleteTarget?.title}
              </span>{" "}
              (<span className="font-mono">{deleteTarget?.fileName}</span>), its
              stored PDF, extracted chunks, and embeddings.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isDeleting}
              className="border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isDeleting}
              onClick={(event: MouseEvent<HTMLButtonElement>) => {
                event.preventDefault();
                void handleConfirmDelete();
              }}
            >
              {isDeleting ? (
                <>
                  <Loader2
                    className="size-4 animate-spin"
                    aria-hidden="true"
                  />
                  Deleting...
                </>
              ) : (
                "Delete PDF"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
