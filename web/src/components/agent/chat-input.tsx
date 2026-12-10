"use client";

import { useState } from "react";
import { SendHorizontal, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export interface ChatInputProps {
  running: boolean;
  /** False when no engine is available: sending is disabled. */
  canSend: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

/** Enter sends, Shift+Enter inserts a newline; while running the button becomes `Dừng`. */
export function ChatInput({ running, canSend, onSend, onStop }: ChatInputProps) {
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
      className="flex items-end gap-1.5 border-t border-sidebar-border p-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <Textarea
        aria-label="Hỏi về vault…"
        placeholder="Hỏi về vault…"
        value={text}
        rows={2}
        className="max-h-40 min-h-9 resize-none text-xs md:text-xs"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      {running ? (
        <Button type="button" size="sm" variant="outline" onClick={onStop}>
          <Square className="size-3" />
          Dừng
        </Button>
      ) : (
        <Button type="submit" size="icon-sm" aria-label="Gửi" disabled={sendDisabled}>
          <SendHorizontal className="size-3.5" />
        </Button>
      )}
    </form>
  );
}
