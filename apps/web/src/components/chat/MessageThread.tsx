"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import {
  Bot,
  FileSearch,
  FileText,
  Info,
  Loader2,
  Sparkles,
  User,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  INSUFFICIENT_CONTEXT_ANSWER_TEXT,
  parseCitationSegments,
} from "@/lib/chatUtils";
import type { ChatCitation, MessageDto } from "@/types/chat";

interface MessageThreadProps {
  messages: MessageDto[];
  pendingUserMessage: string | null;
  isLoadingConversation: boolean;
  isSending: boolean;
  insufficientContextMessageIds: ReadonlySet<string>;
  activeScopeLabel: string;
  hasReadyDocuments: boolean;
  onSelectCitation: (citation: ChatCitation) => void;
}

/**
 * Renders chronological user and assistant messages with inline verified `[Source N]`
 * citations, source cards, insufficient-context notices, and pending-turn feedback.
 */
export function MessageThread({
  messages,
  pendingUserMessage,
  isLoadingConversation,
  isSending,
  insufficientContextMessageIds,
  activeScopeLabel,
  hasReadyDocuments,
  onSelectCitation,
}: MessageThreadProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, pendingUserMessage, isSending]);

  if (isLoadingConversation) {
    return (
      <div
        className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6"
        aria-label="Loading conversation history"
      >
        <div className="ml-auto max-w-md space-y-2 rounded-2xl border border-indigo-500/20 bg-indigo-500/10 p-4">
          <Skeleton className="h-3.5 w-48 bg-indigo-500/20" />
        </div>
        <div className="max-w-2xl space-y-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
          <Skeleton className="h-3.5 w-full bg-zinc-800" />
          <Skeleton className="h-3.5 w-11/12 bg-zinc-800" />
          <Skeleton className="h-3.5 w-2/3 bg-zinc-800" />
        </div>
      </div>
    );
  }

  if (messages.length === 0 && !pendingUserMessage) {
    return (
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        <div className="max-w-md space-y-4 rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-6 text-center">
          <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <Sparkles className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-medium text-white">
              Ask grounded questions
            </h2>
            <p className="text-xs leading-relaxed text-zinc-400">
              Currently scoped to{" "}
              <span className="font-medium text-indigo-300">
                {activeScopeLabel}
              </span>
              . Answers cite exact retrieved document chunks and page numbers.
            </p>
          </div>
          {!hasReadyDocuments ? (
            <Button
              asChild
              size="sm"
              className="bg-indigo-500 text-white hover:bg-indigo-400"
            >
              <Link href="/dashboard">Upload &amp; Process a PDF</Link>
            </Button>
          ) : (
            <p className="font-mono text-[11px] text-zinc-500">
              Press Enter to send &bull; Shift+Enter for a newline
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
      {messages.map((msg) => {
        const isUser = msg.role === "user";

        if (isUser) {
          return (
            <div key={msg.id} className="flex justify-end gap-3">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-indigo-500/30 bg-indigo-500/15 px-4 py-3 text-sm leading-relaxed text-zinc-100 sm:max-w-[75%]">
                <p className="whitespace-pre-wrap break-words">{msg.content}</p>
              </div>
              <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
                <User className="size-4" aria-hidden="true" />
              </div>
            </div>
          );
        }

        const segments = parseCitationSegments(msg.content, msg.citations);
        const isInsufficient =
          insufficientContextMessageIds.has(msg.id) ||
          (msg.citations.length === 0 &&
            msg.content === INSUFFICIENT_CONTEXT_ANSWER_TEXT);

        return (
          <div key={msg.id} className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-indigo-400">
              <Bot className="size-4" aria-hidden="true" />
            </div>

            <div className="min-w-0 max-w-[88%] flex-1 space-y-3 rounded-2xl rounded-tl-sm border border-zinc-800/90 bg-zinc-900/70 p-4 sm:max-w-[82%]">
              {isInsufficient ? (
                <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  <Info
                    className="size-4 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <span>
                    Insufficient document context — no matching passages were
                    found for this question.
                  </span>
                </div>
              ) : null}

              <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">
                {segments.map((segment, index) => {
                  if (segment.type === "text") {
                    return <span key={index}>{segment.text}</span>;
                  }

                  return (
                    <button
                      key={`${segment.citation.chunkId}-${index}`}
                      type="button"
                      onClick={() => onSelectCitation(segment.citation)}
                      className="mx-0.5 inline-flex items-center rounded border border-indigo-500/40 bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-indigo-200 transition-colors hover:border-indigo-400 hover:bg-indigo-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                    >
                      {segment.text}
                    </button>
                  );
                })}
              </div>

              {msg.citations.length > 0 ? (
                <div className="space-y-2 border-t border-zinc-800/80 pt-3">
                  <p className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                    <FileSearch className="size-3.5" aria-hidden="true" />
                    Verified Sources ({msg.citations.length})
                  </p>
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    {msg.citations.map((citation) => (
                      <button
                        key={`${citation.sourceIndex}-${citation.chunkId}`}
                        type="button"
                        onClick={() => onSelectCitation(citation)}
                        className="flex min-w-0 w-full items-start gap-2.5 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950/80 p-2.5 text-left transition-colors hover:border-indigo-500/40 hover:bg-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                      >
                        <Badge className="mt-0.5 shrink-0 bg-indigo-500/20 font-mono text-[10px] text-indigo-200">
                          Source {citation.sourceIndex}
                        </Badge>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1 truncate text-xs font-medium text-zinc-100">
                            <FileText
                              className="size-3 shrink-0 text-zinc-400"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {citation.documentTitle}
                            </span>
                          </p>
                          <div className="mt-1 flex min-w-0 items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                            <span className="min-w-0 truncate">
                              {citation.fileName}
                            </span>
                            {citation.pageNumber !== null ? (
                              <span className="shrink-0 rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-indigo-200">
                                Page {citation.pageNumber}
                              </span>
                            ) : null}
                            <span className="shrink-0 text-emerald-300">
                              {Math.round(citation.similarity * 100)}%
                            </span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        );
      })}

      {isSending && pendingUserMessage ? (
        <>
          <div className="flex justify-end gap-3">
            <div className="max-w-[85%] rounded-2xl rounded-tr-sm border border-indigo-500/30 bg-indigo-500/15 px-4 py-3 text-sm leading-relaxed text-zinc-100 sm:max-w-[75%]">
              <p className="whitespace-pre-wrap break-words">
                {pendingUserMessage}
              </p>
            </div>
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
              <User className="size-4" aria-hidden="true" />
            </div>
          </div>

          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-3"
          >
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-indigo-400">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            </div>
            <div className="w-full max-w-xl space-y-2.5 rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-900/70 p-4">
              <p className="text-xs font-medium text-indigo-300">
                Searching document embeddings &amp; generating grounded answer...
              </p>
              <Skeleton className="h-3 w-full bg-zinc-800" />
              <Skeleton className="h-3 w-4/5 bg-zinc-800" />
            </div>
          </div>
        </>
      ) : null}

      <div ref={bottomRef} />
    </div>
  );
}
