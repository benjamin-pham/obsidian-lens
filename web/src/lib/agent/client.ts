"use client";

import type { AgUiEvent } from "@/lib/agent/ag-ui";
import { CUSTOM_OPEN_NOTE, EventType } from "@/lib/agent/ag-ui";
import {
  toAttachmentMeta,
  toRawAttachments,
  type PendingAttachment,
} from "@/lib/agent/attachment-client";
import { newUuid, useAgentStore } from "@/stores/agent-store";

export const BUSY_MESSAGE = "Busy, try again later";

/** Events that show assistant output; after one, a failed run no longer gives back its draft. */
const OUTPUT_EVENTS = new Set<string>([
  EventType.TEXT_MESSAGE_START,
  EventType.TEXT_MESSAGE_CONTENT,
  EventType.TOOL_CALL_START,
]);

/** Splits a buffer on blank lines; returns complete events' data and the remainder. */
export function drainSse(buffer: string): { events: string[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  const events: string[] = [];
  for (const part of parts) {
    const data = part
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (data) events.push(data);
  }
  return { events, rest };
}

export function startRun(opts: {
  vault: string;
  text: string;
  /** Files to send with this message; given back as the draft if the run fails before any output. */
  attachments?: PendingAttachment[];
  onOpenNote: (slug: string) => void;
}): { abort(): void } {
  const store = useAgentStore;
  const runId = newUuid();
  const controller = new AbortController();
  const { threadId, sessionId, engine, model } = store.getState();
  const files = opts.attachments ?? [];
  const draft = { text: opts.text, attachments: files };
  store.getState().beginRun(runId, opts.text, toAttachmentMeta(files));
  // The draft (text + files) is held until the first assistant output: any
  // failure before it gives the draft back to the composer.
  let output = false;
  const keep = () => (output ? undefined : draft);

  const handle = (e: AgUiEvent) => {
    if (store.getState().runId !== runId) return;
    if (e.type === EventType.RUN_ERROR && !output) {
      store.getState().failRun(runId, e.message, opts.text, draft);
      return;
    }
    if (OUTPUT_EVENTS.has(e.type)) output = true;
    store.getState().applyEvent(runId, e);
    if (e.type === EventType.CUSTOM && e.name === CUSTOM_OPEN_NOTE) {
      const v: unknown = e.value;
      if (typeof v === "object" && v !== null && typeof (v as { slug?: unknown }).slug === "string") {
        opts.onOpenNote((v as { slug: string }).slug);
      }
    }
  };

  const run = async () => {
    try {
      const attachments = files.length ? await toRawAttachments(files) : [];
      if (controller.signal.aborted) return;
      const res = await fetch(`/api/v/${encodeURIComponent(opts.vault)}/agent/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          engine,
          model,
          message: opts.text,
          ...(sessionId ? { sessionId } : {}),
          ...(attachments.length ? { attachments } : {}),
          runId,
          threadId,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        // The text and files are kept so the user can fix and resend.
        if (res.status === 429) {
          store.getState().failRun(runId, BUSY_MESSAGE, opts.text, draft);
          return;
        }
        let msg = `HTTP ${res.status}`;
        try {
          const j: unknown = await res.json();
          if (typeof j === "object" && j !== null) {
            const { error, detail } = j as { error?: unknown; detail?: unknown };
            if (typeof detail === "string" && detail) msg = detail;
            else if (typeof error === "string") msg = error;
          }
        } catch {
          /* keep default */
        }
        store.getState().failRun(runId, msg, opts.text, draft);
        return;
      }
      if (!res.body) {
        store.getState().failRun(runId, "Empty response", opts.text, draft);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = drainSse(buffer);
        buffer = rest;
        for (const raw of events) {
          try {
            handle(JSON.parse(raw) as AgUiEvent);
          } catch {
            /* ignore malformed event */
          }
        }
      }
      buffer += decoder.decode();
      const tail = drainSse(buffer + "\n\n");
      for (const raw of tail.events) {
        try {
          handle(JSON.parse(raw) as AgUiEvent);
        } catch {
          /* ignore */
        }
      }
      // Stream ended without RUN_FINISHED/RUN_ERROR: just go idle.
      store.getState().finishRun(runId);
    } catch (err) {
      if (controller.signal.aborted) return;
      store
        .getState()
        .failRun(runId, err instanceof Error ? err.message : "Network error", opts.text, keep());
    }
  };
  void run();

  return {
    abort() {
      controller.abort();
      store.getState().finishRun(runId);
    },
  };
}

/**
 * Renders a finished answer through the note pipeline (`/agent/render`).
 * Resolves to the HTML, or null on any failure (error status, network, abort,
 * empty result): the caller then keeps its lightweight render. Never throws.
 */
export async function renderAnswer(
  vault: string,
  markdown: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const res = await fetch(`/api/v/${encodeURIComponent(vault)}/agent/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markdown }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { html?: unknown };
    return typeof data.html === "string" && data.html.length > 0 ? data.html : null;
  } catch {
    return null;
  }
}
