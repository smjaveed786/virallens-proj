"use client";

import type { FormEvent, KeyboardEvent } from "react";
import { Loader2, SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MAX_CHAT_MESSAGE_LENGTH } from "@/lib/chatUtils";

interface MessageComposerProps {
  value: string;
  disabled?: boolean;
  isSending: boolean;
  onChange: (nextValue: string) => void;
  onSubmit: () => void;
}

/**
 * Accessible message composer supporting Enter-to-send, Shift+Enter newlines,
 * and a 2,000-character backend limit indicator.
 */
export function MessageComposer({
  value,
  disabled = false,
  isSending,
  onChange,
  onSubmit,
}: MessageComposerProps) {
  const trimmedLength = value.trim().length;
  const charCount = value.length;
  const isOverLimit = charCount > MAX_CHAT_MESSAGE_LENGTH;
  const canSubmit =
    trimmedLength > 0 && !isOverLimit && !disabled && !isSending;

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (canSubmit) {
        onSubmit();
      }
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSubmit) {
      onSubmit();
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className="border-t border-zinc-800/80 bg-zinc-950/90 p-3 sm:p-4"
    >
      <div className="space-y-2">
        <label htmlFor="chat-message-input" className="sr-only">
          Ask a question about your documents
        </label>
        <Textarea
          id="chat-message-input"
          rows={2}
          maxLength={MAX_CHAT_MESSAGE_LENGTH}
          value={value}
          disabled={disabled || isSending}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask a question grounded in your PDFs... (Enter to send, Shift+Enter for newline)"
          className="min-h-16 resize-none border-zinc-800 bg-zinc-900/70 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:border-indigo-500"
        />

        <div className="flex items-center justify-between gap-2">
          <span
            className={`font-mono text-[11px] ${
              isOverLimit
                ? "text-red-400"
                : charCount >= MAX_CHAT_MESSAGE_LENGTH - 150
                  ? "text-amber-300"
                  : "text-zinc-500"
            }`}
          >
            {charCount} / {MAX_CHAT_MESSAGE_LENGTH}
          </span>

          <Button
            type="submit"
            size="sm"
            disabled={!canSubmit}
            className="bg-indigo-500 text-white hover:bg-indigo-400"
          >
            {isSending ? (
              <>
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                Sending...
              </>
            ) : (
              <>
                <SendHorizontal className="size-3.5" aria-hidden="true" />
                Send
              </>
            )}
          </Button>
        </div>
      </div>
    </form>
  );
}
