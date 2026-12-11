"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Download,
  FileText,
  Loader2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, apiClient } from "@/lib/api/client";
import { formatChatError, resolveCitationChunk } from "@/lib/chatUtils";
import type { ChatCitation } from "@/types/chat";
import type { DocumentChunkRecord } from "@/types/documents";

interface CitationDetailDialogProps {
  citation: ChatCitation | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnauthorized?: () => void;
}

/**
 * Displays verified citation metadata, fetches the exact cited chunk excerpt via `chunkId`,
 * and offers a short-lived signed PDF download action.
 */
export function CitationDetailDialog({
  citation,
  open,
  onOpenChange,
  onUnauthorized,
}: CitationDetailDialogProps) {
  const [chunk, setChunk] = useState<DocumentChunkRecord | null>(null);
  const [isLoadingChunk, setIsLoadingChunk] = useState(false);
  const [chunkError, setChunkError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !citation) {
      return;
    }

    const activeCitation = citation;
    const controller = new AbortController();

    async function loadChunk() {
      setIsLoadingChunk(true);
      setChunk(null);
      setChunkError(null);
      setDownloadError(null);

      try {
        const matched = await resolveCitationChunk(
          activeCitation,
          (page, limit) =>
            apiClient.listDocumentChunks(
              activeCitation.documentId,
              {
                versionId: activeCitation.documentVersionId,
                page,
                limit,
              },
              controller.signal,
            ),
        );

        if (controller.signal.aborted) {
          return;
        }

        if (!matched) {
          setChunkError(
            "The exact cited excerpt could not be found in the current document chunks.",
          );
          return;
        }

        setChunk(matched);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const formatted = formatChatError(err);
        if (formatted.isUnauthorized) {
          onUnauthorized?.();
        }
        setChunkError(formatted.message);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingChunk(false);
        }
      }
    }

    void loadChunk();

    return () => {
      controller.abort();
    };
  }, [open, citation, onUnauthorized]);

  async function handleDownloadPdf() {
    if (!citation || isDownloading) {
      return;
    }

    setIsDownloading(true);
    setDownloadError(null);

    try {
      const result = await apiClient.getDocumentDownloadUrl(citation.documentId);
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
      setDownloadError(formatChatError(err).message);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-zinc-800 bg-zinc-950 text-zinc-100 sm:max-w-xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <Badge className="bg-indigo-500/20 font-mono text-xs text-indigo-200">
              Source {citation?.sourceIndex}
            </Badge>
            {citation?.pageNumber !== null &&
            citation?.pageNumber !== undefined ? (
              <Badge
                variant="outline"
                className="border-zinc-800 font-mono text-xs text-zinc-300"
              >
                Page {citation.pageNumber}
              </Badge>
            ) : null}
            {citation ? (
              <Badge
                variant="outline"
                className="border-emerald-500/30 bg-emerald-500/10 font-mono text-xs text-emerald-300"
              >
                {Math.round(citation.similarity * 100)}% match
              </Badge>
            ) : null}
          </div>
          <DialogTitle className="flex items-center gap-2 pt-1 text-base text-white">
            <FileText
              className="size-4 shrink-0 text-indigo-400"
              aria-hidden="true"
            />
            <span className="truncate">
              {citation?.documentTitle ?? "Source Citation"}
            </span>
          </DialogTitle>
          <DialogDescription className="font-mono text-xs text-zinc-400">
            {citation?.fileName} &bull; Chunk #{citation?.chunkIndex}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {isLoadingChunk ? (
            <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
              <Skeleton className="h-3.5 w-full bg-zinc-800" />
              <Skeleton className="h-3.5 w-11/12 bg-zinc-800" />
              <Skeleton className="h-3.5 w-4/5 bg-zinc-800" />
            </div>
          ) : chunkError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-200"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <span>{chunkError}</span>
            </div>
          ) : chunk ? (
            <ScrollArea className="max-h-72 rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-200">
                {chunk.content}
              </p>
            </ScrollArea>
          ) : null}

          {downloadError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              <AlertCircle
                className="mt-0.5 size-3.5 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <span>{downloadError}</span>
            </div>
          ) : null}
        </div>

        <DialogFooter className="border-zinc-800 bg-zinc-900/40 sm:justify-between">
          <span className="font-mono text-[11px] text-zinc-500">
            Verified chunk ID: {citation?.chunkId.slice(0, 8)}...
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!citation || isDownloading}
            onClick={() => void handleDownloadPdf()}
            className="border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800"
          >
            {isDownloading ? (
              <>
                <Loader2
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
                Preparing PDF...
              </>
            ) : (
              <>
                <Download className="size-3.5" aria-hidden="true" />
                Open / Download PDF
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
