import type { TrailStep } from "@/lib/agent/ag-ui";
import type { AttachmentMeta } from "@/lib/agent/attachment-client";
import type { EngineId } from "@/lib/agent/engines";
import type { ChatItem } from "@/stores/agent-store";

/**
 * Saved agent chat sessions, kept in localStorage (one JSON array under
 * `SESSIONS_KEY`, across vaults). A session is resumed by sending its CLI
 * `sessionId` again with its own engine, so both are stored with the messages.
 */
export const SESSIONS_KEY = "vault-agent-sessions";
export const MAX_SESSIONS_PER_VAULT = 30;
export const MAX_TOOL_RESULT_CHARS = 2000;
export const MAX_TITLE_CHARS = 80;

export interface SavedSession {
  /** The chat's threadId. */
  id: string;
  vault: string;
  /** User-chosen name; the first question is used when absent. */
  customTitle?: string;
  createdAt: number;
  updatedAt: number;
  engine: EngineId | null;
  model: string | null;
  /** Claude session_id / Codex thread_id to resume. */
  sessionId?: string;
  items: ChatItem[];
  trail: TrailStep[];
}

export type HistoryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ITEM_KINDS = new Set(["user", "assistant", "tool", "a2ui", "stats", "error"]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function isItem(v: unknown): v is ChatItem {
  return isRecord(v) && typeof v.id === "string" && typeof v.kind === "string" && ITEM_KINDS.has(v.kind);
}

function toAttachment(v: unknown): AttachmentMeta | null {
  if (!isRecord(v)) return null;
  const { name, kind, size } = v;
  if (typeof name !== "string" || (kind !== "text" && kind !== "image")) return null;
  if (typeof size !== "number" || !Number.isFinite(size) || size < 0) return null;
  return { name, kind, size };
}

/** Keeps only well-formed attachment metadata on user items (drops extras such as `data`). */
function sanitizeItem(item: ChatItem): ChatItem {
  if (item.kind !== "user") return item;
  const { attachments: raw, ...rest } = item as ChatItem & { attachments?: unknown };
  if (!Array.isArray(raw)) return rest as ChatItem;
  const attachments = raw.map(toAttachment).filter((a): a is AttachmentMeta => a !== null);
  return (attachments.length ? { ...rest, attachments } : rest) as ChatItem;
}

function isTrailStep(v: unknown): v is TrailStep {
  return isRecord(v) && typeof v.slug === "string" && typeof v.kind === "string";
}

function parseSession(v: unknown): SavedSession | null {
  if (!isRecord(v)) return null;
  const { id, vault, createdAt, updatedAt, items, trail } = v;
  if (typeof id !== "string" || typeof vault !== "string") return null;
  if (typeof createdAt !== "number" || typeof updatedAt !== "number") return null;
  if (!Array.isArray(items)) return null;
  const s: SavedSession = {
    id,
    vault,
    createdAt,
    updatedAt,
    engine: v.engine === "claude" || v.engine === "codex" ? v.engine : null,
    model: typeof v.model === "string" ? v.model : null,
    items: items.filter(isItem).map(sanitizeItem),
    trail: Array.isArray(trail) ? trail.filter(isTrailStep) : [],
  };
  if (typeof v.sessionId === "string") s.sessionId = v.sessionId;
  if (typeof v.customTitle === "string" && v.customTitle.trim()) s.customTitle = v.customTitle;
  return s;
}

function readAll(storage: HistoryStorage): SavedSession[] {
  let raw: string | null;
  try {
    raw = storage.getItem(SESSIONS_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.map(parseSession).filter((s): s is SavedSession => s !== null);
}

/**
 * Writes the list; on a quota error drops the oldest session other than
 * `keepId` and retries. Returns false when nothing could be written.
 */
function writeAll(storage: HistoryStorage, sessions: SavedSession[], keepId?: string): boolean {
  let list = sessions;
  for (;;) {
    try {
      storage.setItem(SESSIONS_KEY, JSON.stringify(list));
      return true;
    } catch {
      const victims = list.filter((s) => s.id !== keepId);
      if (victims.length === 0) return false;
      const oldest = victims.reduce((a, b) => (b.updatedAt < a.updatedAt ? b : a));
      list = list.filter((s) => s !== oldest);
    }
  }
}

function compact(s: SavedSession): SavedSession {
  return {
    ...s,
    items: s.items.map((i): ChatItem => {
      if (i.kind === "tool" && i.result !== undefined) {
        return { ...i, result: cut(i.result, MAX_TOOL_RESULT_CHARS) };
      }
      if (i.kind === "assistant" && !i.done) return { ...i, done: true };
      return i;
    }),
  };
}

export function sessionTitle(s: SavedSession): string {
  if (s.customTitle?.trim()) return s.customTitle.trim();
  const first = s.items.find((i) => i.kind === "user");
  const text = first && first.kind === "user" ? first.text.trim().replace(/\s+/g, " ") : "";
  return text ? cut(text, MAX_TITLE_CHARS) : "Chat session";
}

export function listSessions(storage: HistoryStorage, vault: string): SavedSession[] {
  return readAll(storage)
    .filter((s) => s.vault === vault)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getSession(storage: HistoryStorage, id: string): SavedSession | null {
  return readAll(storage).find((s) => s.id === id) ?? null;
}

/** Upserts a session (only once it has a question) and prunes its vault. */
export function saveSession(storage: HistoryStorage, session: SavedSession): void {
  if (!session.items.some((i) => i.kind === "user")) return;
  const all = readAll(storage);
  const prev = all.find((s) => s.id === session.id);
  const next = compact(
    prev?.customTitle && session.customTitle === undefined
      ? { ...session, customTitle: prev.customTitle }
      : session,
  );
  const others = all.filter((s) => s.id !== session.id);
  const sameVault = [next, ...others.filter((s) => s.vault === next.vault)]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SESSIONS_PER_VAULT);
  const list = [...others.filter((s) => s.vault !== next.vault), ...sameVault];
  if (!list.includes(next)) return;
  writeAll(storage, list, next.id);
}

export function deleteSession(storage: HistoryStorage, id: string): void {
  const all = readAll(storage);
  if (!all.some((s) => s.id === id)) return;
  writeAll(storage, all.filter((s) => s.id !== id));
}

/** Sets a custom name (trimmed, capped); a blank name restores the default title. */
export function renameSession(storage: HistoryStorage, id: string, title: string): void {
  const all = readAll(storage);
  const idx = all.findIndex((s) => s.id === id);
  if (idx === -1) return;
  const name = title.trim().replace(/\s+/g, " ").slice(0, MAX_TITLE_CHARS);
  const { customTitle: _old, ...rest } = all[idx];
  void _old;
  all[idx] = name ? { ...rest, customTitle: name } : rest;
  writeAll(storage, all, id);
}
