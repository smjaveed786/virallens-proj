"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  FileSearch,
  FileText,
  Loader2,
  MessageSquareText,
  Search,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  WorkspaceShell,
  type WorkspaceUser,
} from "@/components/workspace/WorkspaceShell";
import { apiClient } from "@/lib/api/client";
import { formatChatError } from "@/lib/chatUtils";
import { buildDocumentChatHref } from "@/lib/workspaceNav";
import type { VectorSearchResponse } from "@/types/chat";
import type { DocumentListItem } from "@/types/documents";

const DOCUMENTS_SCOPE_LIMIT = 100;
const TOP_K_OPTIONS = [3, 5, 10] as const;

interface SearchWorkspaceProps {
  user: WorkspaceUser;
}

/**
 * Semantic vector search workspace backed by pgvector similarity retrieval
 * across the authenticated user's indexed PDF chunks.
 */
export function SearchWorkspace({ user }: SearchWorkspaceProps) {
  const [documents, setDocuments] = useState<DocumentListItem[]>([]);
  const [totalDocuments, setTotalDocuments] = useState<number | null>(null);
  const [isLoadingDocuments, setIsLoadingDocuments] = useState(true);
  const [documentsError, setDocumentsError] = useState<string | null>(null);
  const [docsReloadTick, setDocsReloadTick] = useState(0);

  const [query, setQuery] = useState("");
  const [selectedDocumentId, setSelectedDocumentId] = useState<string>("");
  const [topK, setTopK] = useState<number>(5);

  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResponse, setSearchResponse] =
    useState<VectorSearchResponse | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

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

  const readyDocuments = useMemo(
    () => documents.filter((doc) => doc.status === "ready"),
    [documents],
  );

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchError("Enter a search query to retrieve matching passages.");
      return;
    }

    setIsSearching(true);
    setSearchError(null);

    try {
      const response = await apiClient.searchDocuments({
        query: trimmed,
        topK,
        ...(selectedDocumentId ? { documentId: selectedDocumentId } : {}),
      });
      setSearchResponse(response);
    } catch (err) {
      const formatted = formatChatError(err);
      if (formatted.isUnauthorized) {
        setSessionExpired(true);
      }
      setSearchError(formatted.message);
    } finally {
      setIsSearching(false);
    }
  }

  return (
    <WorkspaceShell user={user} totalDocuments={totalDocuments}>
      <div className="space-y-6">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-indigo-400">
            Semantic Retrieval
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Vector Document Search
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Query Gemini pgvector embeddings directly to inspect top matching
            chunks, page numbers, and cosine similarity scores.
          </p>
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
                  Sign in again to continue searching your indexed documents.
                </p>
              </div>
            </div>
            <Button
              asChild
              size="sm"
              className="w-fit bg-amber-500 text-zinc-950 hover:bg-amber-400"
            >
              <Link href="/login?next=/dashboard/search">Sign in again</Link>
            </Button>
          </div>
        ) : null}

        <Card className="border-zinc-800/90 bg-zinc-900/50 text-zinc-100">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-white">
              <FileSearch
                className="size-4 text-indigo-400"
                aria-hidden="true"
              />
              Search Indexed Chunks
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Runs semantic similarity search across your Ready PDF chunks
              using Gemini embeddings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleSearch} className="space-y-3">
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-500"
                    aria-hidden="true"
                  />
                  <Input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search concepts, figures, dates, or clauses..."
                    aria-label="Semantic search query"
                    disabled={isSearching}
                    className="h-10 border-zinc-800 bg-zinc-950 pl-9 text-sm text-white placeholder:text-zinc-500 focus-visible:border-indigo-500"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={isSearching || readyDocuments.length === 0}
                  className="h-10 bg-indigo-500 px-5 text-white hover:bg-indigo-400 disabled:opacity-60"
                >
                  {isSearching ? (
                    <>
                      <Loader2
                        className="size-4 animate-spin"
                        aria-hidden="true"
                      />
                      Searching...
                    </>
                  ) : (
                    <>
                      <Search className="size-4" aria-hidden="true" />
                      Search
                    </>
                  )}
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="flex items-center gap-2 text-zinc-400">
                  <span>Scope</span>
                  <select
                    aria-label="Document scope"
                    value={selectedDocumentId}
                    onChange={(event) =>
                      setSelectedDocumentId(event.target.value)
                    }
                    disabled={isLoadingDocuments || isSearching}
                    className="h-8 max-w-[240px] rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  >
                    <option value="">All Ready Documents</option>
                    {readyDocuments.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.title}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center gap-2 text-zinc-400">
                  <span>Top K</span>
                  <select
                    aria-label="Top K results"
                    value={topK}
                    onChange={(event) =>
                      setTopK(Number.parseInt(event.target.value, 10))
                    }
                    disabled={isSearching}
                    className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 font-mono text-xs text-zinc-100 outline-none focus:border-indigo-500"
                  >
                    {TOP_K_OPTIONS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </label>

                {documentsError ? (
                  <button
                    type="button"
                    onClick={() => setDocsReloadTick((t) => t + 1)}
                    className="text-red-300 underline hover:text-red-200"
                  >
                    Retry loading documents
                  </button>
                ) : null}
              </div>
            </form>

            {!isLoadingDocuments && readyDocuments.length === 0 ? (
              <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-dashed border-zinc-800 bg-zinc-950/60 p-4 sm:flex-row sm:items-center">
                <div className="space-y-1">
                  <p className="text-sm font-medium text-zinc-200">
                    No indexed documents ready for search
                  </p>
                  <p className="text-xs text-zinc-400">
                    Upload a PDF and click Process in Document Library to
                    generate embeddings before searching.
                  </p>
                </div>
                <Button
                  asChild
                  size="sm"
                  className="bg-indigo-500 text-white hover:bg-indigo-400"
                >
                  <Link href="/dashboard">Go to Document Library</Link>
                </Button>
              </div>
            ) : null}

            {searchError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
              >
                <AlertCircle
                  className="mt-0.5 size-4 shrink-0 text-red-400"
                  aria-hidden="true"
                />
                <span>{searchError}</span>
              </div>
            ) : null}
          </CardContent>
        </Card>

        {isSearching ? (
          <div className="space-y-3" aria-label="Searching document embeddings">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className="space-y-2 rounded-xl border border-zinc-800/80 bg-zinc-900/50 p-4"
              >
                <Skeleton className="h-4 w-52 bg-zinc-800" />
                <Skeleton className="h-3.5 w-full bg-zinc-800/80" />
                <Skeleton className="h-3.5 w-4/5 bg-zinc-800/80" />
              </div>
            ))}
          </div>
        ) : searchResponse ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
              <p>
                Found{" "}
                <span className="font-mono font-medium text-white">
                  {searchResponse.totalResults}
                </span>{" "}
                {searchResponse.totalResults === 1 ? "passage" : "passages"} for{" "}
                <span className="text-zinc-200">
                  &ldquo;{searchResponse.query}&rdquo;
                </span>
              </p>
              <span className="font-mono text-[11px] text-zinc-500">
                {searchResponse.model} &bull; {searchResponse.dimensions}d
              </span>
            </div>

            {searchResponse.results.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 px-6 py-10 text-center">
                <Sparkles
                  className="size-6 text-zinc-500"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-zinc-200">
                  No matching chunks found
                </p>
                <p className="max-w-md text-xs text-zinc-400">
                  Try broader terminology or switch scope to All Ready
                  Documents.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {searchResponse.results.map((result, idx) => (
                  <Card
                    key={result.chunkId}
                    className="border-zinc-800/90 bg-zinc-900/60 text-zinc-100"
                  >
                    <CardContent className="space-y-3 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge className="bg-indigo-500/20 font-mono text-[10px] text-indigo-200">
                              Match #{idx + 1}
                            </Badge>
                            {result.pageNumber !== null ? (
                              <Badge
                                variant="outline"
                                className="border-indigo-500/30 bg-indigo-500/10 font-mono text-[10px] text-indigo-200"
                              >
                                Page {result.pageNumber}
                              </Badge>
                            ) : null}
                            <Badge
                              variant="outline"
                              className="border-emerald-500/30 bg-emerald-500/10 font-mono text-[10px] text-emerald-300"
                            >
                              {Math.round(result.similarity * 100)}% similarity
                            </Badge>
                            <span className="font-mono text-[11px] text-zinc-500">
                              Chunk #{result.chunkIndex}
                            </span>
                          </div>
                          <p className="flex items-center gap-1.5 text-sm font-medium text-white">
                            <FileText
                              className="size-3.5 shrink-0 text-zinc-400"
                              aria-hidden="true"
                            />
                            <span className="truncate">
                              {result.documentTitle}
                            </span>
                            <span className="truncate font-mono text-xs font-normal text-zinc-500">
                              ({result.fileName})
                            </span>
                          </p>
                        </div>

                        <Button
                          asChild
                          variant="outline"
                          size="xs"
                          className="shrink-0 border-zinc-800 bg-zinc-950 text-zinc-200 hover:border-indigo-500/40 hover:bg-zinc-900"
                        >
                          <Link
                            href={buildDocumentChatHref(result.documentId)}
                          >
                            <MessageSquareText
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            Ask in Chat
                          </Link>
                        </Button>
                      </div>

                      <p className="whitespace-pre-wrap break-words rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-3 text-xs leading-relaxed text-zinc-200">
                        {result.content}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </WorkspaceShell>
  );
}
