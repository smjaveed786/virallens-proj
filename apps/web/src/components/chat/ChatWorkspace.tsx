"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, PanelLeft, Plus } from "lucide-react";
import { CitationDetailDialog } from "@/components/chat/CitationDetailDialog";
import { ConversationSidebar } from "@/components/chat/ConversationSidebar";
import { DocumentScopeBar } from "@/components/chat/DocumentScopeBar";
import { MessageComposer } from "@/components/chat/MessageComposer";
import { MessageThread } from "@/components/chat/MessageThread";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  WorkspaceShell,
  type WorkspaceUser,
} from "@/components/workspace/WorkspaceShell";
import { apiClient } from "@/lib/api/client";
import { formatChatError } from "@/lib/chatUtils";
import type { PaginationMeta } from "@/types/api";
import type {
  ChatCitation,
  ConversationDto,
  MessageDto,
} from "@/types/chat";
import type { DocumentListItem } from "@/types/documents";

const CONVERSATIONS_PAGE_LIMIT = 20;
const CONVERSATION_MESSAGES_LIMIT = 50;
const DOCUMENTS_SCOPE_LIMIT = 100;

interface ChatWorkspaceProps {
  user: WorkspaceUser;
  initialDocumentId?: string | null;
}

/**
 * Coordinates conversation history, immutable document scope, RAG turns,
 * citation excerpt inspection, and responsive mobile drawers.
 */
export function ChatWorkspace({ user, initialDocumentId }: ChatWorkspaceProps) {
  const router = useRouter();

  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [totalDocuments, setTotalDocuments] = useState<number | null>(null);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [docsReloadTick, setDocsReloadTick] = useState(0);

  const [conversations, setConversations] = useState<ConversationDto[]>([]);
  const [convPagination, setConvPagination] = useState<PaginationMeta | null>(
    null,
  );
  const [convPage, setConvPage] = useState(1);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [conversationsError, setConversationsError] = useState<string | null>(
    null,
  );
  const [convsReloadTick, setConvsReloadTick] = useState(0);

  const [activeConversation, setActiveConversation] =
    useState<ConversationDto | null>(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(
    initialDocumentId ?? null,
  );
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [insufficientContextIds, setInsufficientContextIds] = useState<
    Set<string>
  >(() => new Set());
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);

  const [draft, setDraft] = useState("");
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(
    null,
  );
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  const [selectedCitation, setSelectedCitation] = useState<ChatCitation | null>(
    null,
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const isSendingRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDocuments() {
      setIsLoadingDocuments(true);
      setDocumentsError(null);

      try {
        const res = await apiClient.listDocuments(
          { page: 1, limit: DOCUMENTS_SCOPE_LIMIT },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setDocuments(res.documents);
        setTotalDocuments(res.pagination.total);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const formatted = formatChatError(err);
        if (formatted.isUnauthorized) {
          setSessionExpired(true);
        }
        setDocumentsError(formatted.message);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingDocuments(false);
        }
      }
    }

    void loadDocuments();

    return () => {
      controller.abort();
    };
  }, [docsReloadTick]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadConversations() {
      setIsLoadingConversations(true);
      setConversationsError(null);

      try {
        const res = await apiClient.listConversations(
          { page: convPage, limit: CONVERSATIONS_PAGE_LIMIT },
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setConversations(res.conversations);
        setConvPagination(res.pagination);
      } catch (err) {
        if (controller.signal.aborted) {
          return;
        }
        const formatted = formatChatError(err);
        if (formatted.isUnauthorized) {
          setSessionExpired(true);
        }
        setConversationsError(formatted.message);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingConversations(false);
        }
      }
    }

    void loadConversations();

    return () => {
      controller.abort();
    };
  }, [convPage, convsReloadTick]);

  const readyDocuments = useMemo(
    () => documents.filter((doc) => doc.status === "ready"),
    [documents],
  );

  const documentTitleById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const doc of documents) {
      map[doc.id] = doc.title;
    }
    return map;
  }, [documents]);

  // If the URL supplied ?documentId=... for a document that is missing or not Ready,
  // inform the user safely once documents finish loading without passing an unusable ID.
  const requestedMissingDocNotice = useMemo(() => {
    if (
      activeConversation ||
      !selectedDocumentId ||
      isLoadingDocuments ||
      documentsError
    ) {
      return null;
    }
    const found = documents.find((doc) => doc.id === selectedDocumentId);
    if (!found) {
      return "The requested document from the URL was not found. Select a Ready document or ask across all documents.";
    }
    if (found.status !== "ready") {
      return `"${found.title}" is currently ${found.status}. Process it in Document Library before chatting with it.`;
    }
    return null;
  }, [
    activeConversation,
    selectedDocumentId,
    isLoadingDocuments,
    documentsError,
    documents,
  ]);

  const effectiveUnlockedDocId = useMemo(() => {
    if (!selectedDocumentId) {
      return null;
    }
    return readyDocuments.some((d) => d.id === selectedDocumentId)
      ? selectedDocumentId
      : null;
  }, [selectedDocumentId, readyDocuments]);

  const fallbackLockedDocTitle = useMemo(() => {
    if (!activeConversation?.documentId) {
      return null;
    }
    for (const msg of messages) {
      const cited = msg.citations.find(
        (c) => c.documentId === activeConversation.documentId,
      );
      if (cited) {
        return cited.documentTitle;
      }
    }
    return null;
  }, [activeConversation, messages]);

  const activeScopeLabel = useMemo(() => {
    if (activeConversation) {
      return activeConversation.documentId
        ? (documentTitleById[activeConversation.documentId] ??
            fallbackLockedDocTitle ??
            "Scoped Document")
        : "All Ready Documents";
    }
    return effectiveUnlockedDocId
      ? (documentTitleById[effectiveUnlockedDocId] ?? "Selected Document")
      : "All Ready Documents";
  }, [
    activeConversation,
    documentTitleById,
    fallbackLockedDocTitle,
    effectiveUnlockedDocId,
  ]);

  const handleSelectConversation = useCallback(
    async (conversationId: string) => {
      if (isSendingRef.current) {
        return;
      }

      setMobileSidebarOpen(false);
      setChatError(null);
      setIsLoadingConversation(true);

      try {
        const res = await apiClient.getConversation(conversationId, {
          limit: CONVERSATION_MESSAGES_LIMIT,
        });
        setActiveConversation(res.conversation);
        setMessages(res.messages);
        setSelectedDocumentId(res.conversation.documentId);
      } catch (err) {
        const formatted = formatChatError(err);
        if (formatted.isUnauthorized) {
          setSessionExpired(true);
        }
        setChatError(formatted.message);
      } finally {
        setIsLoadingConversation(false);
      }
    },
    [],
  );

  const handleNewChat = useCallback(() => {
    if (isSendingRef.current) {
      return;
    }
    setMobileSidebarOpen(false);
    setActiveConversation(null);
    setMessages([]);
    setSelectedDocumentId(null);
    setPendingUserMessage(null);
    setChatError(null);
    if (initialDocumentId) {
      router.replace("/dashboard/chat");
    }
  }, [initialDocumentId, router]);

  const handleDeleteConversation = useCallback(
    async (conversationId: string) => {
      try {
        await apiClient.deleteConversation(conversationId);
        if (activeConversation?.id === conversationId) {
          setActiveConversation(null);
          setMessages([]);
          setSelectedDocumentId(null);
        }

        if (conversations.length === 1 && convPage > 1) {
          setConvPage((p) => Math.max(1, p - 1));
        } else {
          setConvsReloadTick((t) => t + 1);
        }
      } catch (err) {
        const formatted = formatChatError(err);
        if (formatted.isUnauthorized) {
          setSessionExpired(true);
        }
        setChatError(formatted.message);
      }
    },
    [activeConversation, conversations.length, convPage],
  );

  const handleSendMessage = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || isSendingRef.current) {
      return;
    }

    isSendingRef.current = true;
    setIsSending(true);
    setChatError(null);
    setPendingUserMessage(trimmed);
    setDraft("");

    try {
      const result = await apiClient.askQuestion({
        message: trimmed,
        ...(activeConversation
          ? { conversationId: activeConversation.id }
          : effectiveUnlockedDocId
            ? { documentId: effectiveUnlockedDocId }
            : {}),
      });

      setActiveConversation(result.conversation);
      setSelectedDocumentId(result.conversation.documentId);
      setMessages((prev) => [
        ...prev,
        result.userMessage,
        result.assistantMessage,
      ]);

      if (result.insufficientContext) {
        setInsufficientContextIds((prev) => {
          const next = new Set(prev);
          next.add(result.assistantMessage.id);
          return next;
        });
      }

      setPendingUserMessage(null);
      setConvPage(1);
      setConvsReloadTick((t) => t + 1);
    } catch (err) {
      // Preserve the user's draft if the API call fails.
      setDraft(trimmed);
      setPendingUserMessage(null);
      const formatted = formatChatError(err);
      if (formatted.isUnauthorized) {
        setSessionExpired(true);
      }
      setChatError(formatted.message);
    } finally {
      isSendingRef.current = false;
      setIsSending(false);
    }
  }, [draft, activeConversation, effectiveUnlockedDocId]);

  function renderSidebar(onClose?: () => void) {
    return (
      <ConversationSidebar
        conversations={conversations}
        pagination={convPagination}
        activeConversationId={activeConversation?.id ?? null}
        documentTitleById={documentTitleById}
        isLoading={isLoadingConversations}
        error={conversationsError}
        isBusy={isSending || isLoadingConversation}
        onNewChat={handleNewChat}
        onSelectConversation={(id) => void handleSelectConversation(id)}
        onDeleteConversation={handleDeleteConversation}
        onPageChange={setConvPage}
        onRetry={() => setConvsReloadTick((t) => t + 1)}
        onClose={onClose}
      />
    );
  }

  return (
    <WorkspaceShell user={user} totalDocuments={totalDocuments}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
              Grounded Intelligence
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              RAG Document Chat
            </h1>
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
                  Sign in again to continue querying your documents.
                </p>
              </div>
            </div>
            <Button
              asChild
              size="sm"
              className="w-fit bg-amber-500 text-zinc-950 hover:bg-amber-400"
            >
              <Link href="/login?next=/dashboard/chat">Sign in again</Link>
            </Button>
          </div>
        ) : null}

        <div className="flex h-[calc(100vh-13rem)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/40 lg:flex-row">
          {/* Desktop Conversation Sidebar */}
          <aside className="hidden w-80 shrink-0 overflow-hidden border-r border-zinc-800/80 lg:flex lg:flex-col">
            {renderSidebar()}
          </aside>

          {/* Mobile Conversation Header Bar */}
          <div className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/90 px-4 py-2.5 lg:hidden">
            <Dialog open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-zinc-800 bg-zinc-900/80 text-zinc-200 hover:bg-zinc-900"
                >
                  <PanelLeft className="size-4" aria-hidden="true" />
                  History
                </Button>
              </DialogTrigger>
              <DialogContent
                showCloseButton={false}
                className="h-[80vh] max-w-sm overflow-hidden border-zinc-800 bg-zinc-950 p-0 text-zinc-100"
              >
                <DialogHeader className="sr-only">
                  <DialogTitle>Conversations</DialogTitle>
                  <DialogDescription>
                    Browse, start, or delete your RAG conversations.
                  </DialogDescription>
                </DialogHeader>
                {renderSidebar(() => setMobileSidebarOpen(false))}
              </DialogContent>
            </Dialog>

            <Button
              type="button"
              size="sm"
              disabled={isSending || isLoadingConversation}
              onClick={handleNewChat}
              className="bg-indigo-500 text-white hover:bg-indigo-400"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New Chat
            </Button>
          </div>

          {/* Chat Area */}
          <section className="flex min-w-0 flex-1 flex-col bg-zinc-950/40">
            <DocumentScopeBar
              readyDocuments={readyDocuments}
              selectedDocumentId={effectiveUnlockedDocId}
              isLocked={Boolean(activeConversation)}
              lockedDocumentId={activeConversation?.documentId ?? null}
              fallbackDocumentTitle={fallbackLockedDocTitle}
              isLoadingDocuments={isLoadingDocuments}
              documentsError={documentsError}
              requestedMissingDocNotice={requestedMissingDocNotice}
              disabled={isSending || isLoadingConversation}
              onSelectDocument={(docId) => setSelectedDocumentId(docId)}
              onNewChatForScopeChange={handleNewChat}
              onRetryDocuments={() => setDocsReloadTick((t) => t + 1)}
            />

            {chatError ? (
              <div
                role="alert"
                className="mx-4 mt-3 flex items-start justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200 sm:mx-5"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0 text-red-400"
                    aria-hidden="true"
                  />
                  <span>{chatError}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setChatError(null)}
                  className="shrink-0 text-red-200 hover:bg-red-500/20"
                >
                  Dismiss
                </Button>
              </div>
            ) : null}

            <MessageThread
              messages={messages}
              pendingUserMessage={pendingUserMessage}
              isLoadingConversation={isLoadingConversation}
              isSending={isSending}
              insufficientContextMessageIds={insufficientContextIds}
              activeScopeLabel={activeScopeLabel}
              hasReadyDocuments={readyDocuments.length > 0}
              onSelectCitation={setSelectedCitation}
            />

            <MessageComposer
              value={draft}
              disabled={isLoadingConversation}
              isSending={isSending}
              onChange={setDraft}
              onSubmit={() => void handleSendMessage()}
            />
          </section>
        </div>
      </div>

      <CitationDetailDialog
        citation={selectedCitation}
        open={Boolean(selectedCitation)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedCitation(null);
          }
        }}
        onUnauthorized={() => setSessionExpired(true)}
      />
    </WorkspaceShell>
  );
}
