"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Copy, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { AttachmentChips } from "@/components/agent/attachment-chips";
import { A2uiSurface } from "@/components/agent/a2ui/a2ui-surface";
import { NoteProse } from "@/components/obsidian/note-prose";
import { renderAnswer } from "@/lib/agent/client";
import { copyText } from "@/lib/clipboard";
import { renderAssistantMarkdown } from "@/lib/agent/markdown";
import { noteHref } from "@/lib/obsidian/url";
import type { ChatItem } from "@/stores/agent-store";
import { cn } from "cn";

export const TOOL_ARGS_PREVIEW_CHARS = 60;

export interface ChatMessageProps {
  vault: string;
  item: ChatItem;
  running: boolean;
  onA2uiAction: (name: string, ctx: Record<string, unknown>) => void;
  /** Retry of an error item: the panel restores its kept draft, else resends `retryText`. */
  onRetry: (errorId: string, retryText: string) => void;
  /** The error kept its draft (text + files), so Retry is offered even with no text. */
  hasRetryDraft?: boolean;
}

/**
 * Assistant text is model output. While it streams it is rendered as Markdown
 * through a strict sanitizing pipeline (no raw HTML, no images, no `javascript:`
 * links). Once done, it is rendered server-side through the note pipeline
 * (`renderAnswer`: note sanitizer + remote-resource filter) and shown as an
 * interactive note; on any failure the lightweight render stays. Memoized, so
 * only the message that is streaming re-renders on each delta.
 */
const AssistantText = memo(function AssistantText({
  vault,
  id,
  text,
  done,
}: {
  vault: string;
  id: string;
  text: string;
  done: boolean;
}) {
  const router = useRouter();
  const html = useMemo(() => renderAssistantMarkdown(text), [text]);
  const [note, setNote] = useState<{ text: string; html: string } | null>(null);

  useEffect(() => {
    if (!done || !text.trim()) return;
    const controller = new AbortController();
    void renderAnswer(vault, text, controller.signal).then((rendered) => {
      if (rendered && !controller.signal.aborted)
        setNote({ text, html: rendered });
    });
    return () => controller.abort();
  }, [vault, text, done]);

  if (note && note.text === text) {
    return (
      <NoteProse
        html={note.html}
        idPrefix={`chat-${id}`}
        className="agent-note"
        variant="chat"
        onInternalLinkClick={(slug) => router.push(noteHref(vault, slug))}
      />
    );
  }

  return (
    <div
      data-testid="assistant-markdown"
      className={cn(
        "agent-markdown text-xs leading-relaxed break-words text-foreground",
        "[&_a]:text-primary [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-0.5 [&_code]:font-mono",
        "[&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-4",
        "[&_p]:my-1 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-muted [&_pre]:p-1.5 [&_ul]:list-disc [&_ul]:pl-4",
        "[&_blockquote]:border-l-2 [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground",
        "[&_table]:border-collapse [&_td]:border [&_td]:px-1 [&_th]:border [&_th]:px-1",
      )}
      // Sanitized by renderAssistantMarkdown (rehype-sanitize, default schema minus images).
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

export const COPY_LABEL_RESET_MS = 1500;

/** Copies an assistant answer's raw Markdown; the label confirms inline. */
function CopyAnswerButton({ text }: { text: string }) {
  const [label, setLabel] = useState<"Copy" | "Copied" | "Copy failed">("Copy");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    const ok = await copyText(text);
    setLabel(ok ? "Copied" : "Copy failed");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      () => setLabel("Copy"),
      COPY_LABEL_RESET_MS,
    );
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-label="Copy as Markdown"
        title="Copy as Markdown"
        className="-mt-1 self-start text-muted-foreground"
        onClick={() => void copy()}
      >
        <Copy aria-hidden="true" />
        {label}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {label === "Copy" ? "" : label}
      </span>
    </>
  );
}

/** One chat item. */
export function ChatMessage({
  vault,
  item,
  running,
  onA2uiAction,
  onRetry,
  hasRetryDraft = false,
}: ChatMessageProps) {
  switch (item.kind) {
    case "user":
      return (
        <div
          data-chat-anchor={item.id}
          className="ml-6 scroll-mt-2 self-end rounded-lg bg-primary/10 px-2.5 py-1.5 text-xs whitespace-pre-wrap break-words text-foreground"
        >
          {item.text}
          {item.attachments?.length ? (
            <div className="mt-1 whitespace-normal">
              <AttachmentChips items={item.attachments} />
            </div>
          ) : null}
        </div>
      );
    case "assistant":
      return (
        <>
          <AssistantText
            vault={vault}
            id={item.id}
            text={item.text}
            done={item.done}
          />
          {item.done && item.text.trim() ? (
            <CopyAnswerButton text={item.text} />
          ) : null}
        </>
      );
    case "tool": {
      const preview = item.args.slice(0, TOOL_ARGS_PREVIEW_CHARS);
      return (
        <Collapsible>
          <CollapsibleTrigger
            render={
              <button
                type="button"
                className={cn(
                  "flex w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left font-mono text-[11px] text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                  item.error && "text-destructive",
                )}
              />
            }
          >
            <ChevronRight className="size-3 shrink-0 transition-transform duration-150 [[data-open]>&]:rotate-90" />
            <Wrench className="size-3 shrink-0" />
            <span className="shrink-0 font-semibold">{item.name}</span>
            <span className="truncate">{preview}</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-1.5 font-mono text-[10px] whitespace-pre-wrap break-all text-muted-foreground">
              {item.args}
              {item.result !== undefined ? `\n→ ${item.result}` : ""}
            </pre>
          </CollapsibleContent>
        </Collapsible>
      );
    }
    case "a2ui":
      return <A2uiSurface messages={item.messages} onAction={onA2uiAction} />;
    case "stats": {
      const s = item.stats;
      const tokens =
        s.inputTokens !== undefined || s.outputTokens !== undefined
          ? ` · ${s.inputTokens ?? 0}/${s.outputTokens ?? 0} tokens`
          : "";
      return (
        <p className="text-[10px] text-muted-foreground">
          {s.toolCalls} tool · {s.charsRead} chars{tokens}
        </p>
      );
    }
    case "error":
      return (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-2 py-1.5 text-xs text-destructive"
        >
          <span className="min-w-0 break-words">{item.message}</span>
          {(item.retryText || hasRetryDraft) && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={running}
              onClick={() => onRetry(item.id, item.retryText)}
            >
              Retry
            </Button>
          )}
        </div>
      );
    default:
      return null;
  }
}
