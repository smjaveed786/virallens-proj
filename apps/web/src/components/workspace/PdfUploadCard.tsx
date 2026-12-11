"use client";

import { useRef, useState, type DragEvent, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Loader2,
  UploadCloud,
  X,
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
import { ApiError, apiClient } from "@/lib/api/client";
import {
  formatFileSize,
  MAX_DOCUMENT_TITLE_LENGTH,
  validatePdfFile,
} from "@/lib/formatters";
import type { UploadDocumentResult } from "@/types/documents";

interface PdfUploadCardProps {
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
  onUploadSuccess: (result: UploadDocumentResult) => void;
  onUnauthorized?: () => void;
}

/**
 * PDF upload card with drag-and-drop, client-side PDF/size checks, and duplicate-submit protection.
 */
export function PdfUploadCard({
  fileInputRef: externalInputRef,
  onUploadSuccess,
  onUnauthorized,
}: PdfUploadCardProps) {
  const internalInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = externalInputRef ?? internalInputRef;

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  function handleSelectFile(file: File | null) {
    setSuccessMessage(null);

    if (!file) {
      setSelectedFile(null);
      setErrorMessage(null);
      return;
    }

    const validationError = validatePdfFile(file);
    if (validationError) {
      setSelectedFile(null);
      setErrorMessage(validationError);
      if (inputRef.current) {
        inputRef.current.value = "";
      }
      return;
    }

    setErrorMessage(null);
    setSelectedFile(file);
  }

  function clearSelection() {
    setSelectedFile(null);
    setTitle("");
    setErrorMessage(null);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!isUploading) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (isUploading) {
      return;
    }
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    handleSelectFile(droppedFile);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isUploading) {
      return;
    }

    if (!selectedFile) {
      setErrorMessage("Please choose a PDF file to upload.");
      return;
    }

    const validationError = validatePdfFile(selectedFile);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    const trimmedTitle = title.trim();
    if (trimmedTitle.length > MAX_DOCUMENT_TITLE_LENGTH) {
      setErrorMessage(
        `Document title must be ${MAX_DOCUMENT_TITLE_LENGTH} characters or fewer.`,
      );
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await apiClient.uploadDocument(
        selectedFile,
        trimmedTitle || undefined,
      );
      clearSelection();
      setSuccessMessage(
        `Uploaded "${result.document.title}". Click Process below to extract text and generate embeddings.`,
      );
      onUploadSuccess(result);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isUnauthorized) {
          onUnauthorized?.();
        }
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Failed to upload PDF. Please try again.");
      }
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <Card className="border-zinc-800/90 bg-zinc-900/60 ring-zinc-800">
      <CardHeader className="border-b border-zinc-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base text-white">
              Upload PDF Document
            </CardTitle>
            <CardDescription className="text-zinc-400">
              Private encrypted storage &bull; PDF only &bull; Maximum 10 MB
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className="border-indigo-500/30 bg-indigo-500/10 font-mono text-[11px] text-indigo-300"
          >
            POST /api/documents
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="pt-4">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`relative rounded-xl border border-dashed p-5 transition-colors ${
              isDragging
                ? "border-indigo-400 bg-indigo-500/10"
                : "border-zinc-700/90 bg-zinc-950/70 hover:border-zinc-600"
            }`}
          >
            <input
              ref={inputRef}
              id="pdf-upload-input"
              type="file"
              accept="application/pdf,.pdf"
              disabled={isUploading}
              onChange={(event) =>
                handleSelectFile(event.target.files?.[0] ?? null)
              }
              aria-label="Select a PDF document to upload"
              className="sr-only"
            />

            {!selectedFile ? (
              <div className="flex flex-col items-center justify-center gap-2 text-center sm:flex-row sm:justify-between sm:text-left">
                <div className="flex flex-col items-center gap-3 sm:flex-row">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
                    <UploadCloud className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-zinc-200">
                      Drag and drop a PDF here, or choose from your device
                    </p>
                    <p className="text-xs text-zinc-400">
                      Files are stored privately per account in{" "}
                      <span className="font-mono text-zinc-300">
                        virallens-documents
                      </span>
                      .
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  disabled={isUploading}
                  onClick={() => inputRef.current?.click()}
                  className="border-zinc-700 bg-zinc-900 text-zinc-100 hover:bg-zinc-800"
                >
                  <FileUp className="size-4" aria-hidden="true" />
                  Choose PDF
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
                    <FileUp className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {selectedFile.name}
                    </p>
                    <p className="font-mono text-xs text-zinc-400">
                      {formatFileSize(selectedFile.size)} &bull; application/pdf
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isUploading}
                  onClick={clearSelection}
                  className="w-fit text-zinc-400 hover:text-zinc-100"
                >
                  <X className="size-4" aria-hidden="true" />
                  Clear
                </Button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <label
                htmlFor="document-title"
                className="block text-xs font-medium uppercase tracking-wider text-zinc-300"
              >
                Document Title{" "}
                <span className="font-normal normal-case text-zinc-500">
                  (optional)
                </span>
              </label>
              <Input
                id="document-title"
                type="text"
                value={title}
                disabled={isUploading}
                maxLength={MAX_DOCUMENT_TITLE_LENGTH}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Q4 Architecture Specification"
                className="border-zinc-800 bg-zinc-950 text-zinc-100 placeholder:text-zinc-500"
              />
            </div>

            <Button
              type="submit"
              disabled={!selectedFile || isUploading}
              className="bg-indigo-500 text-white hover:bg-indigo-400 sm:min-w-36"
            >
              {isUploading ? (
                <>
                  <Loader2
                    className="size-4 animate-spin"
                    aria-hidden="true"
                  />
                  Uploading...
                </>
              ) : (
                <>
                  <UploadCloud className="size-4" aria-hidden="true" />
                  Upload PDF
                </>
              )}
            </Button>
          </div>

          {isUploading ? (
            <div
              role="status"
              aria-live="polite"
              className="space-y-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs text-indigo-200"
            >
              <div className="flex items-center justify-between">
                <span>Uploading and validating PDF signature...</span>
                <span className="font-mono">In progress</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-950">
                <div className="h-full w-2/3 animate-pulse rounded-full bg-indigo-400" />
              </div>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              <AlertCircle
                className="mt-0.5 size-4 shrink-0 text-red-400"
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          {successMessage ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200"
            >
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0 text-emerald-400"
                aria-hidden="true"
              />
              <span>{successMessage}</span>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
