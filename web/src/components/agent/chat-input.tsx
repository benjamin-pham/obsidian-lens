"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUp, Paperclip, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AttachmentChips } from "@/components/agent/attachment-chips";
import { MentionPicker } from "@/components/agent/mention-picker";
import { checkFiles, type PendingAttachment } from "@/lib/agent/attachment-client";
import {
  findMentionQuery,
  flattenTree,
  formatMentionToken,
  rankMentionItems,
  type MentionItem,
  type MentionQuery,
} from "@/lib/agent/mentions";
import type { TreeNode } from "@/lib/obsidian/types";
import { useAgentStore } from "@/stores/agent-store";

const ACCEPT_TEXT = ".md,.txt,.csv,.json";
const ACCEPT_ALL = ".md,.txt,.csv,.json,image/png,image/jpeg,image/webp";
const ERROR_MS = 4000;

function revoke(list: PendingAttachment[]) {
  for (const a of list) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
}

function sameToken(a: MentionQuery | null, b: MentionQuery | null): boolean {
  return !!a && !!b && a.start === b.start && a.kind === b.kind && a.query === b.query;
}

export interface ChatInputProps {
  running: boolean;
  /** False when no engine is available: sending is disabled. */
  canSend: boolean;
  onSend: (text: string, attachments: PendingAttachment[]) => void;
  onStop: () => void;
  /** Left side of the toolbar under the textarea (model picker, graph toggle). */
  toolbar?: ReactNode;
  /** Vault tree used for `@file:` / `@directory:` suggestions. */
  tree?: TreeNode[];
  /** Whether the active engine accepts image attachments (default `true`). */
  supportsImages?: boolean;
}

/**
 * Claude Code–style composer: a rounded box with a borderless textarea and a
 * toolbar row below it. Enter sends, Shift+Enter inserts a newline; while
 * running the send button becomes `Stop`. Files are attached with the 📎
 * button, drag-and-drop or image paste; a send that fails before any output (or
 * an error's Retry) comes back as the store `draft` and is restored here.
 */
export function ChatInput({
  running,
  canSend,
  onSend,
  onStop,
  toolbar,
  tree = [],
  supportsImages = true,
}: ChatInputProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [activeIndex, setActiveIndex] = useState(0);
  // The exact token (offset + kind + query) the user dismissed with Escape.
  const [dismissed, setDismissed] = useState<MentionQuery | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const attachmentsRef = useRef(attachments);
  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  // Object URLs of the thumbnails are released when the composer goes away.
  useEffect(() => () => revoke(attachmentsRef.current), []);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), ERROR_MS);
    return () => clearTimeout(t);
  }, [error]);

  // A send that failed before any output puts its text and files back into the composer.
  useEffect(
    () =>
      useAgentStore.subscribe((s, prev) => {
        if (!s.draft || s.draft === prev.draft) return;
        const taken = s.takeDraft();
        if (!taken) return;
        setText(taken.text);
        setAttachments((cur) => {
          revoke(cur);
          // Previews were revoked on send: make fresh ones for the restored images.
          return taken.attachments.map((a) =>
            a.kind === "image" ? { ...a, previewUrl: URL.createObjectURL(a.file) } : a,
          );
        });
      }),
    [],
  );

  const addFiles = (files: File[]) => {
    if (files.length === 0) return;
    const { accepted, errors } = checkFiles(attachments, files, { allowImages: supportsImages });
    if (accepted.length) setAttachments((prev) => [...prev, ...accepted]);
    setError(errors.length ? errors.join(" ") : null);
  };

  const removeAt = (index: number) => {
    const target = attachments[index];
    if (!target) return;
    revoke([target]);
    setAttachments((prev) => prev.filter((a) => a.id !== target.id));
  };
  const allItems = useMemo(() => flattenTree(tree), [tree]);
  const mention = useMemo(() => findMentionQuery(text, caret), [text, caret]);
  const suggestions = useMemo(
    () => (mention ? rankMentionItems(allItems, mention) : []),
    [allItems, mention],
  );
  const pickerOpen = !!mention && !sameToken(mention, dismissed) && suggestions.length > 0;
  const active = Math.min(activeIndex, Math.max(suggestions.length - 1, 0));

  const syncCaret = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart ?? el.value.length;
    // Escape only applies to the current token: drop it once the query ends or changes.
    const next = findMentionQuery(el.value, pos);
    setDismissed((d) => (d && sameToken(next, d) ? d : null));
    setCaret(pos);
    setActiveIndex(0);
  };

  const pick = (item: MentionItem) => {
    if (!mention) return;
    const token = `${formatMentionToken(item.kind, item.path)} `;
    const next = text.slice(0, mention.start) + token + text.slice(mention.end);
    const pos = mention.start + token.length;
    setText(next);
    setCaret(pos);
    setActiveIndex(0);
    requestAnimationFrame(() => boxRef.current?.setSelectionRange(pos, pos));
    boxRef.current?.setSelectionRange(pos, pos);
  };
  const trimmed = text.trim();
  const sendDisabled = running || !canSend || (trimmed.length === 0 && attachments.length === 0);

  const send = () => {
    if (sendDisabled) return;
    if (!supportsImages && attachments.some((a) => a.kind === "image")) {
      setError("Remove image attachments or switch engine to send.");
      return;
    }
    onSend(trimmed, attachments);
    revoke(attachments);
    setAttachments([]);
    setText("");
  };

  return (
    <form
      className="shrink-0 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (files.length === 0) return;
        e.preventDefault();
        addFiles(files);
      }}
    >
      <div className="relative flex flex-col rounded-xl border border-input bg-background shadow-xs transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 dark:bg-input/30">
        {pickerOpen && (
          <MentionPicker
            items={suggestions}
            activeIndex={active}
            onPick={pick}
            onHover={setActiveIndex}
          />
        )}
        {attachments.length > 0 && (
          <div className="px-2 pt-2">
            <AttachmentChips
              items={attachments.map((a) => ({
                name: a.file.name,
                kind: a.kind,
                size: a.file.size,
                previewUrl: a.previewUrl,
              }))}
              onRemove={removeAt}
            />
          </div>
        )}
        <textarea
          ref={boxRef}
          aria-label="Ask about this vault…"
          placeholder="Ask about this vault…"
          value={text}
          rows={2}
          className="field-sizing-content max-h-40 min-h-12 w-full resize-none bg-transparent px-3 pt-2.5 pb-1 text-xs outline-none placeholder:text-muted-foreground"
          onChange={(e) => {
            setText(e.target.value);
            syncCaret(e.target);
          }}
          onSelect={(e) => syncCaret(e.currentTarget)}
          onPaste={(e) => {
            const images = Array.from(e.clipboardData?.files ?? []).filter((f) =>
              f.type.startsWith("image/"),
            );
            if (images.length === 0) return;
            e.preventDefault();
            addFiles(images);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (pickerOpen) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = suggestions.length;
                setActiveIndex((active + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(suggestions[active]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setDismissed(mention);
                return;
              }
            }
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <div className="flex items-center gap-1 px-1.5 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Attach files"
              title="Attach files"
              className="text-muted-foreground"
              disabled={running}
              onClick={() => fileRef.current?.click()}
            >
              <Paperclip />
            </Button>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={supportsImages ? ACCEPT_ALL : ACCEPT_TEXT}
              hidden
              tabIndex={-1}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            {toolbar}
          </div>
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
      {error && (
        <p role="alert" className="px-1 pt-1 text-[11px] text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
