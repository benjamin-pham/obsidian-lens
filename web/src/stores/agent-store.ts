"use client";

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";

import {
  CUSTOM_A2UI,
  CUSTOM_AGENT_TRAIL,
  CUSTOM_OPEN_NOTE,
  EventType,
  type AgUiEvent,
  type RunStats,
  type TrailKind,
  type TrailStep,
} from "@/lib/agent/ag-ui";
import type { A2uiMessage } from "@/lib/agent/a2ui";
import type { AttachmentMeta, PendingAttachment } from "@/lib/agent/attachment-client";
import type { EngineId } from "@/lib/agent/engines";
import {
  deleteSession as deleteSaved,
  getSession,
  renameSession as renameSaved,
  saveSession,
  type HistoryStorage,
} from "@/lib/agent/chat-history";

export type ChatItem =
  | {
      kind: "user";
      id: string;
      text: string;
      /** Send time, ms since epoch. */
      createdAt: number;
      /** Metadata of the files sent with this message (never their content). */
      attachments?: AttachmentMeta[];
    }
  | { kind: "assistant"; id: string; text: string; done: boolean }
  | { kind: "tool"; id: string; name: string; args: string; result?: string; error?: boolean }
  | { kind: "a2ui"; id: string; messages: A2uiMessage[] }
  | { kind: "stats"; id: string; stats: RunStats }
  | { kind: "error"; id: string; message: string; retryText: string };

export interface PendingHighlight {
  slug: string;
  quote: string;
  heading?: string;
  nonce: number;
}

/** Text and files of a message whose run failed before any output, for the composer to restore. */
export type ChatDraft = { text: string; attachments: PendingAttachment[] };

export const AGENT_PREFS_KEY = "vault-agent-prefs";

interface AgentState {
  vault: string | null;
  threadId: string;
  sessionId?: string;
  runId?: string;
  status: "idle" | "running";
  items: ChatItem[];
  trail: TrailStep[];
  pendingHighlight: PendingHighlight | null;
  engine: EngineId | null;
  model: string | null;
  /** Bumped whenever saved sessions change, so history lists can re-read. */
  historyRev: number;
  /** Set when a run fails before any output; the composer takes it back. */
  draft: ChatDraft | null;
  /**
   * Drafts by error item id, so that error's Retry can put the text and files
   * back into the composer. In memory only (never saved with the session).
   */
  retryDrafts: Record<string, ChatDraft>;
  reset: (vault: string) => void;
  beginRun: (runId: string, text: string, attachments?: AttachmentMeta[]) => void;
  applyEvent: (runId: string, e: AgUiEvent) => void;
  requestHighlight: (h: Omit<PendingHighlight, "nonce">) => void;
  clearHighlight: () => void;
  setEngine: (e: EngineId, model: string) => void;
  /** Marks the run idle if it is still the current one (used by the client). */
  finishRun: (runId: string) => void;
  /** Appends an error item for the current run and sets idle; `draft` is kept for the composer. */
  failRun: (runId: string, message: string, retryText?: string, draft?: ChatDraft) => void;
  /** Returns the pending draft and clears it. */
  takeDraft: () => ChatDraft | null;
  /** Makes the draft kept for error `errorId` pending again; false when there is none. */
  restoreDraft: (errorId: string) => boolean;
  /** Opens a saved session (messages, trail, CLI session and its engine/model). */
  loadSession: (id: string) => void;
  /** Deletes a saved session; deleting the open one starts a fresh conversation. */
  deleteSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
}

const noopStorage: StateStorage & HistoryStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

/** localStorage when available (browser), else a no-op store. */
export function getHistoryStorage(): HistoryStorage {
  return typeof window !== "undefined" && window.localStorage ? window.localStorage : noopStorage;
}

let idCounter = 0;
export function newId(prefix = "i"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${newId("u")}`;
}

const KIND_RANK: Record<TrailKind, number> = { visited: 0, read: 1, opened: 2 };

function upsertTrail(trail: TrailStep[], step: TrailStep): TrailStep[] {
  const idx = trail.findIndex((t) => t.slug === step.slug);
  if (idx === -1) return [...trail, step];
  const cur = trail[idx];
  if (KIND_RANK[step.kind] <= KIND_RANK[cur.kind]) return trail;
  const next = trail.slice();
  next[idx] = { ...cur, kind: step.kind };
  return next;
}

function lastUserText(items: ChatItem[]): string {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i];
    if (it.kind === "user") return it.text;
  }
  return "";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function patchItem(
  items: ChatItem[],
  id: string,
  fn: (item: ChatItem) => ChatItem,
): ChatItem[] {
  const idx = items.findIndex((i) => i.id === id);
  if (idx === -1) return items;
  const next = items.slice();
  next[idx] = fn(items[idx]);
  return next;
}

export const useAgentStore = create<AgentState>()(
  persist(
    (set, get) => {
      /** Saves the current conversation and bumps `historyRev`. */
      const saveCurrent = () => {
        const s = get();
        if (!s.vault) return;
        const first = s.items.find((i) => i.kind === "user");
        saveSession(getHistoryStorage(), {
          id: s.threadId,
          vault: s.vault,
          createdAt: first && first.kind === "user" ? first.createdAt : Date.now(),
          updatedAt: Date.now(),
          engine: s.engine,
          model: s.model,
          ...(s.sessionId ? { sessionId: s.sessionId } : {}),
          items: s.items,
          trail: s.trail,
        });
        set((st) => ({ historyRev: st.historyRev + 1 }));
      };
      const freshConversation = (vault: string) => ({
        vault,
        threadId: newUuid(),
        sessionId: undefined,
        runId: undefined,
        status: "idle" as const,
        items: [],
        trail: [],
        pendingHighlight: null,
        draft: null,
        retryDrafts: {},
      });
      return {
      vault: null,
      threadId: newUuid(),
      sessionId: undefined,
      runId: undefined,
      status: "idle",
      items: [],
      trail: [],
      pendingHighlight: null,
      engine: null,
      model: null,
      historyRev: 0,
      draft: null,
      retryDrafts: {},

      reset: (vault) => set(freshConversation(vault)),

      loadSession: (id) => {
        const saved = getSession(getHistoryStorage(), id);
        if (!saved) return;
        set({
          vault: saved.vault,
          threadId: saved.id,
          sessionId: saved.sessionId,
          runId: undefined,
          status: "idle",
          items: saved.items,
          trail: saved.trail,
          pendingHighlight: null,
          draft: null,
          retryDrafts: {},
          ...(saved.engine && saved.model ? { engine: saved.engine, model: saved.model } : {}),
        });
      },

      deleteSession: (id) => {
        deleteSaved(getHistoryStorage(), id);
        const s = get();
        set({
          historyRev: s.historyRev + 1,
          ...(s.threadId === id && s.vault ? freshConversation(s.vault) : {}),
        });
      },

      renameSession: (id, title) => {
        renameSaved(getHistoryStorage(), id, title);
        set((s) => ({ historyRev: s.historyRev + 1 }));
      },

      beginRun: (runId, text, attachments) =>
        set((s) => ({
          runId,
          status: "running",
          items: [
            ...s.items,
            {
              kind: "user",
              id: newId("u"),
              text,
              createdAt: Date.now(),
              ...(attachments?.length
                ? { attachments: attachments.map(({ name, kind, size }) => ({ name, kind, size })) }
                : {}),
            },
          ],
        })),

      finishRun: (runId) => {
        if (get().runId !== runId) return;
        set((s) => ({
          status: "idle",
          items: s.items.map((i) =>
            i.kind === "assistant" && !i.done ? { ...i, done: true } : i,
          ),
        }));
        saveCurrent();
      },

      failRun: (runId, message, retryText, draft) => {
        if (get().runId !== runId) return;
        const id = newId("e");
        set((s) => ({
          status: "idle",
          ...(draft ? { draft, retryDrafts: { ...s.retryDrafts, [id]: draft } } : {}),
          items: [
            ...s.items,
            {
              kind: "error",
              id,
              message,
              retryText: retryText ?? lastUserText(s.items),
            },
          ],
        }));
        saveCurrent();
      },

      takeDraft: () => {
        const draft = get().draft;
        if (draft) set({ draft: null });
        return draft;
      },

      restoreDraft: (errorId) => {
        const draft = get().retryDrafts[errorId];
        if (!draft) return false;
        set({ draft });
        return true;
      },

      applyEvent: (runId, e) => {
        if (get().runId !== runId) return;
        switch (e.type) {
          case EventType.TEXT_MESSAGE_START: {
            const id = `a-${e.messageId}`;
            set((s) =>
              s.items.some((i) => i.id === id)
                ? s
                : { items: [...s.items, { kind: "assistant", id, text: "", done: false }] },
            );
            return;
          }
          case EventType.TEXT_MESSAGE_CONTENT: {
            const id = `a-${e.messageId}`;
            set((s) => {
              if (!s.items.some((i) => i.id === id)) {
                return {
                  items: [...s.items, { kind: "assistant", id, text: e.delta, done: false }],
                };
              }
              return {
                items: patchItem(s.items, id, (i) =>
                  i.kind === "assistant" ? { ...i, text: i.text + e.delta } : i,
                ),
              };
            });
            return;
          }
          case EventType.TEXT_MESSAGE_END: {
            const id = `a-${e.messageId}`;
            set((s) => ({
              items: patchItem(s.items, id, (i) =>
                i.kind === "assistant" ? { ...i, done: true } : i,
              ),
            }));
            return;
          }
          case EventType.TOOL_CALL_START: {
            const id = `t-${e.toolCallId}`;
            set((s) =>
              s.items.some((i) => i.id === id)
                ? s
                : {
                    items: [
                      ...s.items,
                      { kind: "tool", id, name: e.toolCallName, args: "" },
                    ],
                  },
            );
            return;
          }
          case EventType.TOOL_CALL_ARGS: {
            const id = `t-${e.toolCallId}`;
            set((s) => ({
              items: patchItem(s.items, id, (i) =>
                i.kind === "tool" ? { ...i, args: i.args + e.delta } : i,
              ),
            }));
            return;
          }
          case EventType.TOOL_CALL_RESULT: {
            const id = `t-${e.toolCallId}`;
            set((s) => ({
              items: patchItem(s.items, id, (i): ChatItem =>
                i.kind === "tool" ? { ...i, result: typeof e.content === "string" ? e.content : JSON.stringify(e.content) } : i,
              ),
            }));
            return;
          }
          case EventType.CUSTOM: {
            const value: unknown = e.value;
            if (e.name === CUSTOM_AGENT_TRAIL) {
              if (isRecord(value) && typeof value.slug === "string") {
                const step = value as unknown as TrailStep;
                set((s) => ({ trail: upsertTrail(s.trail, step) }));
              }
            } else if (e.name === CUSTOM_OPEN_NOTE) {
              if (isRecord(value) && typeof value.slug === "string") {
                get().requestHighlight({
                  slug: value.slug,
                  quote: typeof value.quote === "string" ? value.quote : "",
                  heading: typeof value.heading === "string" ? value.heading : undefined,
                });
              }
            } else if (e.name === CUSTOM_A2UI) {
              if (Array.isArray(value)) {
                set((s) => ({
                  items: [
                    ...s.items,
                    { kind: "a2ui", id: newId("ui"), messages: value as A2uiMessage[] },
                  ],
                }));
              }
            }
            return;
          }
          case EventType.RUN_FINISHED: {
            const result: unknown = e.result;
            const r = isRecord(result) ? result : {};
            const stats = isRecord(r.stats) ? (r.stats as unknown as RunStats) : null;
            set((s) => ({
              status: "idle",
              sessionId: typeof r.sessionId === "string" ? r.sessionId : s.sessionId,
              items: [
                ...s.items.map((i): ChatItem =>
                  i.kind === "assistant" && !i.done ? { ...i, done: true } : i,
                ),
                ...(stats ? [{ kind: "stats" as const, id: newId("s"), stats }] : []),
              ],
            }));
            saveCurrent();
            return;
          }
          case EventType.RUN_ERROR: {
            get().failRun(runId, e.message);
            return;
          }
          default:
            return;
        }
      },

      requestHighlight: (h) =>
        set((s) => ({
          pendingHighlight: { ...h, nonce: (s.pendingHighlight?.nonce ?? 0) + 1 },
        })),

      clearHighlight: () => set({ pendingHighlight: null }),

      // A Claude session id cannot be resumed by Codex (and vice versa): an
      // engine change starts a new CLI conversation (and a new server read-set).
      // A model change within the same engine keeps the session.
      setEngine: (engine, model) =>
        set((s) => (s.engine === engine ? { engine, model } : { engine, model, sessionId: undefined })),
      };
    },
    {
      name: AGENT_PREFS_KEY,
      storage: createJSONStorage(() =>
        typeof window !== "undefined" && window.localStorage
          ? window.localStorage
          : noopStorage,
      ),
      partialize: (s) => ({ engine: s.engine, model: s.model }),
    },
  ),
);
