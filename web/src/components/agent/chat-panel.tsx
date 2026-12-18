"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Waypoints } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChatInput } from "@/components/agent/chat-input";
import { ChatMessage } from "@/components/agent/chat-message";
import { ChatOutline, buildOutline } from "@/components/agent/chat-outline";
import { EnginePicker } from "@/components/agent/engine-picker";
import { SessionHistory } from "@/components/agent/session-history";
import { TrailGraphDialog } from "@/components/agent/trail-graph";
import { TypingDots } from "@/components/agent/typing-dots";
import { useAgentAvailability } from "@/components/agent/use-agent-availability";
import type { PendingAttachment } from "@/lib/agent/attachment-client";
import { startRun } from "@/lib/agent/client";
import type { GraphData, TreeNode } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useAgentStore } from "@/stores/agent-store";
import { cn } from "cn";

export { useAgentAvailability } from "@/components/agent/use-agent-availability";

const MAX_SLUG_LENGTH = 1024;

/**
 * True when `path` looks like a vault note slug: relative, `/`-separated, no
 * empty/dot segments, no backslashes, schemes or control characters.
 */
export function isNoteSlug(path: unknown): path is string {
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_SLUG_LENGTH) {
    return false;
  }
  if (/[\u0000-\u001f\u007f\\]/.test(path) || path.includes("://")) return false;
  return path.split("/").every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

/** Validates an A2UI action: only `open_note` with string path/quote (+ optional heading). */
export function parseOpenNoteAction(
  name: string,
  ctx: Record<string, unknown>,
): { slug: string; quote: string; heading?: string } | null {
  if (name !== "open_note" || typeof ctx !== "object" || ctx === null) return null;
  const { path, quote, heading } = ctx;
  if (!isNoteSlug(path) || typeof quote !== "string") return null;
  if (heading !== undefined && typeof heading !== "string") return null;
  return heading === undefined ? { slug: path, quote } : { slug: path, quote, heading };
}

export interface ChatPanelProps {
  vault: string;
  /** Vault graph for the `Agent trail` trail mini-graph. */
  graph?: GraphData;
  /** Vault tree for `@` mention suggestions in the composer. */
  tree?: TreeNode[];
}

/**
 * Vault agent chat: `New` on top, messages in the middle, and a Claude Code–style
 * composer at the bottom with the model dropdown, the trail-graph toggle and send.
 * Conversations are saved per vault in localStorage and reopened from `Chat history`.
 */
export function ChatPanel({ vault, graph, tree = [] }: ChatPanelProps) {
  const router = useRouter();
  const { enabled, engines } = useAgentAvailability();

  const items = useAgentStore((s) => s.items);
  const status = useAgentStore((s) => s.status);
  const engine = useAgentStore((s) => s.engine);
  const model = useAgentStore((s) => s.model);
  const reset = useAgentStore((s) => s.reset);
  const threadId = useAgentStore((s) => s.threadId);
  const loadSession = useAgentStore((s) => s.loadSession);
  const deleteSession = useAgentStore((s) => s.deleteSession);
  const setEngine = useAgentStore((s) => s.setEngine);
  const requestHighlight = useAgentStore((s) => s.requestHighlight);
  const retryDrafts = useAgentStore((s) => s.retryDrafts);
  const restoreDraft = useAgentStore((s) => s.restoreDraft);

  const [graphOpen, setGraphOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
  const trailCount = useAgentStore((s) => s.trail.length);

  const listRef = useRef<HTMLDivElement | null>(null);
  const outline = useMemo(() => buildOutline(items), [items]);
  const [activeQuestion, setActiveQuestion] = useState<string | null>(null);

  // The question nearest the top of the visible area is the active outline point.
  useEffect(() => {
    const list = listRef.current;
    if (!list || outline.length < 2 || typeof IntersectionObserver === "undefined") return;
    const root = list.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.getAttribute("data-chat-anchor");
          if (!id) continue;
          if (e.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        const first = outline.find((o) => visible.has(o.id));
        if (first) setActiveQuestion(first.id);
      },
      { root },
    );
    list.querySelectorAll("[data-chat-anchor]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [outline]);

  const jumpTo = useCallback((id: string) => {
    const el = listRef.current?.querySelector(`[data-chat-anchor="${CSS.escape(id)}"]`);
    el?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    setActiveQuestion(id);
  }, []);

  const runRef = useRef<{ abort(): void } | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const abortRun = useCallback(() => {
    const handle = runRef.current;
    runRef.current = null;
    handle?.abort();
  }, []);

  // A different vault (or the first mount) starts a fresh conversation.
  useEffect(() => {
    if (useAgentStore.getState().vault !== vault) {
      abortRun();
      reset(vault);
    }
  }, [vault, reset, abortRun]);

  // Leaving the panel stops the in-flight run so the server frees its slot.
  useEffect(() => abortRun, [abortRun]);

  // Hydrate engine/model: fall back to the first available engine + its first model.
  // A conversation in progress (e.g. a reopened session) keeps its own engine,
  // since its CLI session can only be resumed by that engine.
  const hasItems = items.length > 0;
  useEffect(() => {
    if (hasItems) return;
    const usable = engines.filter((e) => e.available && e.models.length > 0);
    if (usable.length === 0) return;
    const cur = usable.find((e) => e.id === engine);
    if (cur && cur.models.some((m) => m.id === model)) return;
    const pick = cur ?? usable[0];
    setEngine(pick.id, pick.models[0].id);
  }, [engines, engine, model, setEngine, hasItems]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [items, status]);

  const currentEngine = engines.find((e) => e.id === engine);
  const supportsImages = currentEngine?.supportsImages ?? true;
  const canSend =
    enabled &&
    !!currentEngine?.available &&
    currentEngine.models.some((m) => m.id === model);
  const running = status === "running";
  const readOnlyEngine =
    enabled && hasItems && engines.length > 0 && engine !== null && !currentEngine?.available
      ? (currentEngine?.label ?? engine)
      : null;

  const send = useCallback(
    (text: string, attachments?: PendingAttachment[]) => {
      abortRun();
      runRef.current = startRun({
        vault,
        text,
        attachments,
        onOpenNote: (slug) => {
          if (isNoteSlug(slug)) router.push(noteHref(vault, slug));
        },
      });
    },
    [vault, router, abortRun],
  );

  // An error that kept its draft (failed before any output) puts the text and
  // files back into the composer; otherwise its text is sent again.
  const retry = useCallback(
    (errorId: string, retryText: string) => {
      if (!restoreDraft(errorId) && retryText) send(retryText);
    },
    [restoreDraft, send],
  );

  const onA2uiAction = useCallback(
    (name: string, ctx: Record<string, unknown>) => {
      const action = parseOpenNoteAction(name, ctx);
      if (!action) return;
      requestHighlight(action);
      router.push(noteHref(vault, action.slug));
    },
    [requestHighlight, router, vault],
  );

  const onNew = () => {
    abortRun();
    reset(vault);
  };

  const onOpenSession = (id: string) => {
    abortRun();
    loadSession(id);
  };

  const onClear = () => {
    abortRun();
    deleteSession(threadId);
    reset(vault);
    setGraphOpen(false);
    setConfirmClear(false);
  };

  const noEngine = enabled && engines.length > 0 && !engines.some((e) => e.available);

  return (
    <div ref={setPanelEl} data-slot="chat-panel" className="relative flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-end gap-0.5 border-b border-sidebar-border p-1.5">
        <Button type="button" size="xs" variant="ghost" onClick={onNew}>
          <Plus className="size-3" />
          New
        </Button>
        <SessionHistory
          vault={vault}
          engines={engines}
          currentId={threadId}
          disabled={running}
          onOpen={onOpenSession}
        />
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          aria-label="Clear conversation"
          title="Clear conversation"
          disabled={items.length === 0 && !running}
          className="text-muted-foreground hover:text-destructive"
          onClick={() => setConfirmClear(true)}
        >
          <Trash2 />
        </Button>
      </div>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Clear conversation?</DialogTitle>
            <DialogDescription>
              All messages and the agent trail will be deleted. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button type="button" size="sm" variant="outline" />}>
              Cancel
            </DialogClose>
            <Button type="button" size="sm" variant="destructive" onClick={onClear}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="relative flex min-h-0 flex-1 flex-col">
      <ChatOutline entries={outline} activeId={activeQuestion} onJump={jumpTo} />
      <ScrollArea className="min-h-0 flex-1">
        <div
          ref={listRef}
          className={cn("flex flex-col gap-2 p-2", outline.length >= 2 && "pl-5")}
          aria-live="polite"
        >
          {noEngine && (
            <ul className="space-y-1 text-[11px] text-muted-foreground">
              {engines.map((e) => (
                <li key={e.id}>
                  {e.label}
                  {e.reason ? `: ${e.reason}` : ""}
                </li>
              ))}
            </ul>
          )}
          {items.map((item) => (
            <ChatMessage
              key={item.id}
              vault={vault}
              item={item}
              running={running}
              onA2uiAction={onA2uiAction}
              onRetry={retry}
              hasRetryDraft={item.kind === "error" && item.id in retryDrafts}
            />
          ))}
          {running && <TypingDots />}
          <div ref={endRef} />
        </div>
      </ScrollArea>
      </div>

      <TrailGraphDialog
        vault={vault}
        graph={graph}
        open={graphOpen && trailCount > 0}
        onOpenChange={setGraphOpen}
        container={panelEl}
      />

      {readOnlyEngine && (
        <p className="shrink-0 px-3 pb-1 text-[11px] text-muted-foreground">
          {readOnlyEngine} is unavailable — read-only. Pick another model to continue in a new session with that engine.
        </p>
      )}

      <ChatInput
        tree={tree}
        running={running}
        canSend={canSend}
        supportsImages={supportsImages}
        onSend={send}
        onStop={abortRun}
        toolbar={
          <>
            <EnginePicker
              engines={engines}
              engine={engine}
              model={model}
              disabled={running}
              onChange={setEngine}
            />
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label="Agent trail"
              title="Agent trail"
              aria-pressed={graphOpen}
              disabled={trailCount === 0}
              className="text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
              onClick={() => setGraphOpen((v) => !v)}
            >
              <Waypoints />
            </Button>
          </>
        }
      />
    </div>
  );
}
