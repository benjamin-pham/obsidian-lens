"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ChatInput } from "@/components/agent/chat-input";
import { ChatMessage } from "@/components/agent/chat-message";
import { EnginePicker } from "@/components/agent/engine-picker";
import { TrailGraph } from "@/components/agent/trail-graph";
import { useAgentAvailability } from "@/components/agent/use-agent-availability";
import { startRun } from "@/lib/agent/client";
import type { GraphData } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useAgentStore } from "@/stores/agent-store";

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
  /** Vault graph for the `Đường đi` trail mini-graph. */
  graph?: GraphData;
}

/** Vault agent chat: engine/model picker, `Mới`, message list and input. Never persisted. */
export function ChatPanel({ vault, graph }: ChatPanelProps) {
  const router = useRouter();
  const { enabled, engines } = useAgentAvailability();

  const items = useAgentStore((s) => s.items);
  const status = useAgentStore((s) => s.status);
  const engine = useAgentStore((s) => s.engine);
  const model = useAgentStore((s) => s.model);
  const reset = useAgentStore((s) => s.reset);
  const setEngine = useAgentStore((s) => s.setEngine);
  const requestHighlight = useAgentStore((s) => s.requestHighlight);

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
  useEffect(() => {
    const usable = engines.filter((e) => e.available && e.models.length > 0);
    if (usable.length === 0) return;
    const cur = usable.find((e) => e.id === engine);
    if (cur && cur.models.some((m) => m.id === model)) return;
    const pick = cur ?? usable[0];
    setEngine(pick.id, pick.models[0].id);
  }, [engines, engine, model, setEngine]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [items]);

  const currentEngine = engines.find((e) => e.id === engine);
  const canSend =
    enabled &&
    !!currentEngine?.available &&
    currentEngine.models.some((m) => m.id === model);
  const running = status === "running";

  const send = useCallback(
    (text: string) => {
      abortRun();
      runRef.current = startRun({
        vault,
        text,
        onOpenNote: (slug) => {
          if (isNoteSlug(slug)) router.push(noteHref(vault, slug));
        },
      });
    },
    [vault, router, abortRun],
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

  const noEngine = enabled && engines.length > 0 && !engines.some((e) => e.available);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-sidebar-border p-2">
        <EnginePicker
          engines={engines}
          engine={engine}
          model={model}
          disabled={running}
          onChange={setEngine}
        />
        <Button type="button" size="xs" variant="ghost" onClick={onNew}>
          <Plus className="size-3" />
          Mới
        </Button>
      </div>

      <TrailGraph graph={graph} />

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-2 p-2" aria-live="polite">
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
              item={item}
              running={running}
              onA2uiAction={onA2uiAction}
              onRetry={send}
            />
          ))}
          <div ref={endRef} />
        </div>
      </ScrollArea>

      <ChatInput running={running} canSend={canSend} onSend={send} onStop={abortRun} />
    </div>
  );
}
