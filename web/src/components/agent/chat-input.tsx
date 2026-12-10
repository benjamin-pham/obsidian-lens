"use client";

import { useState, type ReactNode } from "react";
import { ArrowUp, Square } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ChatInputProps {
  running: boolean;
  /** False when no engine is available: sending is disabled. */
  canSend: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  /** Left side of the toolbar under the textarea (model picker, graph toggle). */
  toolbar?: ReactNode;
}

/**
 * Claude Code–style composer: a rounded box with a borderless textarea and a
 * toolbar row below it. Enter sends, Shift+Enter inserts a newline; while
 * running the send button becomes `Stop`.
 */
export function ChatInput({ running, canSend, onSend, onStop, toolbar }: ChatInputProps) {
  const [text, setText] = useState("");
  const trimmed = text.trim();
  const sendDisabled = running || !canSend || trimmed.length === 0;

  const send = () => {
    if (sendDisabled) return;
    onSend(trimmed);
    setText("");
  };

  return (
    <form
      className="shrink-0 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="flex flex-col rounded-xl border border-input bg-background shadow-xs transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
        <textarea
          aria-label="Ask about this vault…"
          placeholder="Ask about this vault…"
          value={text}
          rows={2}
          className="field-sizing-content max-h-40 min-h-12 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-xs outline-none placeholder:text-muted-foreground"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-0.5">{toolbar}</div>
          {running ? (
            <Button type="button" size="xs" variant="outline" onClick={onStop}>
              <Square className="size-3" />
              Stop
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon-xs"
              aria-label="Send"
              className="rounded-full"
              disabled={sendDisabled}
            >
              <ArrowUp className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
