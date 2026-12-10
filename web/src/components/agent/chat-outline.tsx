"use client";

import { useId, useState } from "react";
import type { ChatItem } from "@/stores/agent-store";
import { cn } from "cn";

export interface OutlineEntry {
  /** Id of the user message; the chat marks it with `data-chat-anchor`. */
  id: string;
  question: string;
  /** Plain text of the assistant answers up to the next question. */
  answer: string;
  createdAt: number;
}

/** Markdown to rough plain text, for the preview only. */
function plainText(md: string): string {
  return md
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*`~]|(^|\s)_+|_+(\s|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** One entry per user question, with the answers that follow it. */
export function buildOutline(items: ChatItem[]): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  const answers: string[][] = [];
  for (const item of items) {
    if (item.kind === "user") {
      entries.push({ id: item.id, question: item.text, answer: "", createdAt: item.createdAt });
      answers.push([]);
    } else if (item.kind === "assistant" && answers.length > 0) {
      answers[answers.length - 1].push(item.text);
    }
  }
  return entries.map((e, i) => ({ ...e, answer: plainText(answers[i].join("\n\n")) }));
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export interface ChatOutlineProps {
  entries: OutlineEntry[];
  /** Question currently in view. */
  activeId: string | null;
  onJump: (id: string) => void;
}

/**
 * Column of points on the chat's left edge, one per user question. Hover or
 * focus previews the question and its answer; click jumps to it. Hidden with
 * fewer than two questions.
 */
export function ChatOutline({ entries, activeId, onJump }: ChatOutlineProps) {
  const [preview, setPreview] = useState<number | null>(null);
  const cardId = useId();
  if (entries.length < 2) return null;
  const total = entries.length;

  return (
    <nav
      aria-label="Questions in this conversation"
      className="absolute top-1/2 left-0.5 z-10 flex max-h-full -translate-y-1/2 flex-col items-center gap-1.5 overflow-visible py-2"
    >
      {entries.map((entry, i) => {
        const active = entry.id === activeId;
        const open = preview === i;
        return (
          <div key={entry.id} className="relative flex">
            <button
              type="button"
              aria-label={`Go to question ${i + 1}/${total}: ${entry.question}`}
              aria-current={active ? "true" : undefined}
              aria-describedby={open ? cardId : undefined}
              onClick={() => onJump(entry.id)}
              onMouseEnter={() => setPreview(i)}
              onMouseLeave={() => setPreview(null)}
              onFocus={() => setPreview(i)}
              onBlur={() => setPreview(null)}
              className="flex size-3 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <span
                className={cn(
                  "block rounded-full transition-all",
                  active
                    ? "size-2 bg-foreground"
                    : "size-1.5 bg-muted-foreground/50 hover:bg-muted-foreground",
                )}
              />
            </button>
            {open && (
              <div
                id={cardId}
                role="tooltip"
                className="pointer-events-none absolute top-1/2 left-4 z-20 w-60 -translate-y-1/2 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md"
              >
                <div className="truncate text-xs font-semibold">{entry.question}</div>
                {entry.answer && (
                  <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-muted-foreground">
                    {entry.answer}
                  </p>
                )}
                <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                  <span>
                    {i + 1} of {total}
                  </span>
                  <time dateTime={new Date(entry.createdAt).toISOString()}>
                    {TIME_FORMAT.format(entry.createdAt)}
                  </time>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
