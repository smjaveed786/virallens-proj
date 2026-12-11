"use client";

import { useState, type MouseEvent } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
  X,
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDocumentDate } from "@/lib/formatters";
import type { PaginationMeta } from "@/types/api";
import type { ConversationDto } from "@/types/chat";

interface ConversationSidebarProps {
  conversations: ConversationDto[];
  pagination: PaginationMeta | null;
  activeConversationId: string | null;
  documentTitleById: Record<string, string>;
  isLoading: boolean;
  error: string | null;
  isBusy: boolean;
  onNewChat: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onPageChange: (page: number) => void;
  onRetry: () => void;
  onClose?: () => void;
}

/**
 * Paginated conversation history sidebar with new-chat creation and confirmed deletion.
 */
export function ConversationSidebar({
  conversations,
  pagination,
  activeConversationId,
  documentTitleById,
  isLoading,
  error,
  isBusy,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onPageChange,
  onRetry,
  onClose,
}: ConversationSidebarProps) {
  const [deleteTarget, setDeleteTarget] = useState<ConversationDto | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleConfirmDelete() {
    if (!deleteTarget || isDeleting) {
      return;
    }
    setIsDeleting(true);
    try {
      await onDeleteConversation(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <div className="flex h-full flex-col bg-zinc-950/80">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-3">
          <div>
            <h2 className="text-sm font-medium text-white">Conversations</h2>
            {pagination ? (
              <p className="font-mono text-[11px] text-zinc-500">
                {pagination.total} saved
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={isBusy}
              onClick={onNewChat}
              className="bg-indigo-500 text-white hover:bg-indigo-400"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New Chat
            </Button>
            {onClose ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close conversations"
                onClick={onClose}
                className="text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>

        <ScrollArea className="min-w-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block [&_[data-slot=scroll-area-viewport]>div]:w-full">
          <div className="min-w-0 space-y-1.5 p-3">
            {isLoading ? (
              <div className="space-y-2" aria-label="Loading conversations">
                {[0, 1, 2, 3].map((item) => (
                  <div
                    key={item}
                    className="space-y-1.5 rounded-lg border border-zinc-800/70 bg-zinc-900/50 p-3"
                  >
                    <Skeleton className="h-3.5 w-3/4 bg-zinc-800" />
                    <Skeleton className="h-3 w-1/2 bg-zinc-800/80" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div
                role="alert"
                className="space-y-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0 text-red-400"
                    aria-hidden="true"
                  />
                  <span>{error}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={onRetry}
                  className="border-red-500/40 bg-red-500/10 text-red-100 hover:bg-red-500/20"
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 px-4 py-8 text-center">
                <MessageSquare
                  className="size-6 text-zinc-500"
                  aria-hidden="true"
                />
                <p className="text-xs font-medium text-zinc-300">
                  No conversations yet
                </p>
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Ask a question in the chat panel to create your first
                  grounded thread.
                </p>
              </div>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const scopeName = conv.documentId
                  ? (documentTitleById[conv.documentId] ?? "Document")
                  : "All Docs";

                return (
                  <div
                    key={conv.id}
                    className={`group flex items-start gap-1.5 rounded-lg border p-2.5 transition-colors ${
                      isActive
                        ? "border-indigo-500/40 bg-indigo-500/10"
                        : "border-zinc-800/70 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900/80"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onSelectConversation(conv.id)}
                      className="min-w-0 flex-1 text-left outline-none focus-visible:underline disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <p className="truncate text-xs font-medium text-zinc-100">
                        {conv.title}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="max-w-[130px] truncate border-zinc-800 bg-zinc-950/70 px-1.5 py-0 text-[10px] font-normal text-zinc-400"
                        >
                          {scopeName}
                        </Badge>
                        <span className="font-mono text-[10px] text-zinc-500">
                          {formatDocumentDate(conv.updatedAt)}
                        </span>
                      </div>
                    </button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isBusy}
                      aria-label={`Delete conversation ${conv.title}`}
                      onClick={() => setDeleteTarget(conv)}
                      className="shrink-0 text-zinc-500 opacity-80 hover:bg-red-500/15 hover:text-red-300 group-hover:opacity-100"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </ScrollArea>

        {pagination && pagination.totalPages > 1 ? (
          <div className="flex items-center justify-between border-t border-zinc-800/80 px-3 py-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={!pagination.hasPreviousPage || isLoading || isBusy}
              onClick={() => onPageChange(pagination.page - 1)}
              aria-label="Previous conversations page"
              className="text-zinc-300"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              Prev
            </Button>
            <span className="font-mono text-[11px] text-zinc-400">
              {pagination.page} / {pagination.totalPages}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={!pagination.hasNextPage || isLoading || isBusy}
              onClick={() => onPageChange(pagination.page + 1)}
              aria-label="Next conversations page"
              className="text-zinc-300"
            >
              Next
              <ChevronRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>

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
            <AlertDialogTitle>Delete conversation?</AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              This permanently removes{" "}
              <span className="font-medium text-zinc-200">
                {deleteTarget?.title}
              </span>{" "}
              and all messages in this thread. Your uploaded documents are not
              affected.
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
                "Delete conversation"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
