import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EventType, type AgUiEvent, type RunStats } from "@/lib/agent/ag-ui";
import { LIMITS, mcpBaseUrl } from "@/lib/agent/config";
import type { EngineId, EngineInfo } from "@/lib/agent/engines";
import { buildSystemPrompt } from "@/lib/agent/prompt";
import type { RunRegistry } from "@/lib/agent/run-bus";
import {
  isValidSessionId,
  trimErrorMessage,
  type AdapterEvent,
  type EngineAdapter,
} from "@/lib/agent/adapters/types";

import { validateAttachments, type ValidatedAttachment } from "@/lib/agent/attachments";
import { ensureMcpOwnership, type OwnershipResult } from "@/lib/agent/mcp-ownership";
import { composePrompt } from "@/lib/agent/compose-prompt";
import { KILL_GRACE_MS, createProcessTracker } from "@/lib/agent/process-tracker";

export type { RunStats };

export interface RunRequest {
  engine: EngineId;
  model: string;
  message: string;
  attachments: ValidatedAttachment[];
  mentionBlock?: string;
  sessionId?: string;
  runId: string;
  threadId: string;
}

export interface RunDeps {
  registry: RunRegistry;
  adapters: Record<EngineId, EngineAdapter>;
  engines: EngineInfo[];
  timeoutMs?: number;
  /** Client disconnect: aborts the CLI and frees the run slot immediately. */
  signal: AbortSignal;
  /** Confirms the MCP callback URL is this server before a bearer token is issued to the CLI. */
  ensureMcp?: () => Promise<OwnershipResult>;
}

export const MAX_MESSAGE_CHARS = 4_000;
export const MAX_ID_CHARS = 128;
/** Conversation read-sets kept (LRU). */
export const CONVERSATION_CAP = 50;
/** Upper bound on how long `release()` waits for the CLI processes before freeing the slot anyway. */
export const RELEASE_CAP_MS = 5000;

// ---------------------------------------------------------------------------
// Conversation read-sets: one Set<`${slug}#${key}`> per (vault, sessionId), so
// a section read in one turn is `already_read` in the next turn.

const g = globalThis as unknown as { __vaultAgentConversations?: Map<string, Set<string>> };
const conversations: Map<string, Set<string>> = (g.__vaultAgentConversations ??= new Map());

const convKey = (vault: string, sessionId: string) => `${vault}\u0000${sessionId}`;

/** The read-set of a known conversation (refreshes its LRU position), or undefined. */
export function getConversationReadSet(vault: string, sessionId: string): Set<string> | undefined {
  const key = convKey(vault, sessionId);
  const seen = conversations.get(key);
  if (seen) {
    conversations.delete(key);
    conversations.set(key, seen);
  }
  return seen;
}

function registerConversation(vault: string, sessionId: string, seen: Set<string>): void {
  const key = convKey(vault, sessionId);
  conversations.delete(key);
  conversations.set(key, seen);
  while (conversations.size > CONVERSATION_CAP) {
    const oldest = conversations.keys().next().value;
    if (oldest === undefined) break;
    conversations.delete(oldest);
  }
}

// ---------------------------------------------------------------------------
// Request validation

export type ParsedRunRequest = { ok: true; req: RunRequest } | { ok: false; error: string; detail?: string };

const isBoundedId = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_ID_CHARS && !/[\u0000-\u001f]/.test(v);

/** Validates a POST body against the engine list (engine, model, availability, sizes). */
export function parseRunRequest(body: unknown, engines: EngineInfo[]): ParsedRunRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "invalid_body" };
  const b = body as Record<string, unknown>;
  const engine = engines.find((e) => e.id === b.engine);
  if (!engine) return { ok: false, error: "unknown_engine" };
  if (typeof b.model !== "string" || !engine.models.some((m) => m.id === b.model)) {
    return { ok: false, error: "unknown_model" };
  }
  const validated = validateAttachments(b.attachments);
  if (!validated.ok) return { ok: false, error: "invalid_attachment", detail: validated.detail };
  if (engine.supportsImages === false && validated.attachments.some((a) => a.kind === "image")) {
    return {
      ok: false,
      error: "images_not_supported",
      detail: `${engine.label} does not support image attachments.`,
    };
  }
  if (typeof b.message !== "string" || (!b.message.trim() && !validated.attachments.length)) {
    return { ok: false, error: "empty_message" };
  }
  if (b.message.length > MAX_MESSAGE_CHARS) return { ok: false, error: "message_too_long" };
  if (b.sessionId !== undefined && b.sessionId !== null && !isValidSessionId(b.sessionId)) {
    return { ok: false, error: "invalid_session_id" };
  }
  if (!isBoundedId(b.runId)) return { ok: false, error: "invalid_run_id" };
  if (!isBoundedId(b.threadId)) return { ok: false, error: "invalid_thread_id" };
  if (!engine.available) return { ok: false, error: engine.reason ?? "engine_unavailable" };
  const req: RunRequest = {
    engine: engine.id,
    model: b.model,
    message: b.message.trim() ? b.message : "Analyse the attached file(s).",
    attachments: validated.attachments,
    runId: b.runId,
    threadId: b.threadId,
  };
  if (typeof b.sessionId === "string") req.sessionId = b.sessionId;
  return { ok: true, req };
}

// ---------------------------------------------------------------------------
// merge(): adapter events and run-bus events, in arrival order.

type Merged = { from: "adapter"; event: AdapterEvent } | { from: "bus"; event: AgUiEvent };

type Settled =
  | { k: "adapter"; r: IteratorResult<AdapterEvent> }
  | { k: "adapter-error"; err: unknown }
  | { k: "bus"; r: IteratorResult<AgUiEvent> }
  | { k: "abort" };

/**
 * Interleaves the adapter stream and the run's bus. When the adapter ends,
 * `onAdapterDone` runs (closes the bus) and queued bus events are drained.
 * Returns as soon as `signal` aborts. An adapter exception is rethrown.
 */
async function* merge(
  adapter: AsyncIterator<AdapterEvent>,
  bus: AsyncIterator<AgUiEvent>,
  onAdapterDone: () => void,
  signal: AbortSignal
): AsyncGenerator<Merged> {
  const nextAdapter = (): Promise<Settled> =>
    adapter.next().then(
      (r) => ({ k: "adapter", r }),
      (err: unknown) => ({ k: "adapter-error", err })
    );
  const nextBus = (): Promise<Settled> => bus.next().then((r) => ({ k: "bus", r }));
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<Settled>((resolve) => {
    onAbort = () => resolve({ k: "abort" });
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  let pa: Promise<Settled> | null = nextAdapter();
  let pb: Promise<Settled> | null = nextBus();
  try {
    while (pa || pb) {
      const x = await Promise.race([aborted, ...(pa ? [pa] : []), ...(pb ? [pb] : [])]);
      if (x.k === "abort") return;
      if (x.k === "adapter-error") {
        pa = null;
        throw x.err;
      }
      if (x.k === "adapter") {
        if (x.r.done) {
          pa = null;
          onAdapterDone();
        } else {
          pa = nextAdapter();
          yield { from: "adapter", event: x.r.value };
        }
      } else if (x.r.done) {
        pb = null;
      } else {
        pb = nextBus();
        yield { from: "bus", event: x.r.value };
      }
    }
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

// ---------------------------------------------------------------------------

/**
 * Runs one question through a CLI engine and yields AG-UI events:
 * RUN_STARTED → bus events + TEXT_MESSAGE_* → RUN_FINISHED | RUN_ERROR.
 *
 * Registers the run synchronously, so a full registry throws `BusyError`
 * from this call (before any event). The slot is freed, and the CLI aborted,
 * on completion, timeout, `deps.signal` abort or an early `return()`, but only
 * once the run's CLI processes have exited (capped at `RELEASE_CAP_MS`).
 * `released` resolves when the slot has been freed.
 */
export function runAgent(
  req: RunRequest & { vault: string },
  deps: RunDeps
): AsyncIterable<AgUiEvent> & { released: Promise<void> } {
  const engine = deps.engines.find((e) => e.id === req.engine);
  const adapter = deps.adapters[req.engine];
  if (!engine || !adapter) throw new Error(`Unknown engine: ${req.engine}`);
  const binary = engine.binary ?? engine.id;

  const seen = (req.sessionId && getConversationReadSet(req.vault, req.sessionId)) || new Set<string>();
  const run = deps.registry.create(req.vault, seen); // may throw BusyError
  if (req.sessionId) registerConversation(req.vault, req.sessionId, seen);

  const processes = createProcessTracker();
  let releasing: Promise<void> | null = null;
  let markReleased!: () => void;
  const released = new Promise<void>((resolve) => (markReleased = resolve));
  let cwd: string | null = null;
  let cwdRemoval: Promise<void> = Promise.resolve();
  let adapterIt: AsyncIterator<AdapterEvent> | undefined;

  const removeCwd = () => {
    const dir = cwd;
    cwd = null;
    if (dir) cwdRemoval = fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  };
  /** Idempotent: abort, wait for the CLI processes (capped), then free the slot and the cwd. */
  const release = (): Promise<void> => {
    releasing ??= (async () => {
      clearTimeout(timer);
      deps.signal.removeEventListener("abort", onClientAbort);
      run.abort.abort();
      // Unwind an adapter left suspended by a paused consumer (runs its cleanup; harmless if done).
      if (adapterIt) void Promise.resolve(adapterIt.return?.()).catch(() => {});
      let cap: ReturnType<typeof setTimeout> | undefined;
      const capped = new Promise<"cap">((resolve) => (cap = setTimeout(() => resolve("cap"), RELEASE_CAP_MS)));
      const outcome = await Promise.race([processes.killAndWait(KILL_GRACE_MS).then(() => "exited" as const), capped]);
      clearTimeout(cap);
      if (outcome === "cap") {
        console.warn(`[agent] run ${run.id}: CLI still running after ${RELEASE_CAP_MS} ms; freeing the slot anyway`);
      }
      deps.registry.finish(run.id);
      removeCwd();
      await cwdRemoval;
    })().finally(markReleased);
    return releasing;
  };
  /** Fire-and-forget release (abort/timeout): a failure is logged, never left unhandled. */
  const releaseInBackground = () =>
    void release().catch((err) => console.warn(`[agent] run ${run.id}: release failed`, err));
  const onClientAbort = () => releaseInBackground();
  // Unconditional: frees the slot even while the consumer has stopped reading.
  const timer = setTimeout(releaseInBackground, deps.timeoutMs ?? LIMITS.runTimeoutMs);
  if (deps.signal.aborted) releaseInBackground();
  else deps.signal.addEventListener("abort", onClientAbort, { once: true });

  const { threadId, runId } = req;
  const signal = run.abort.signal;

  async function* body(): AsyncGenerator<AgUiEvent> {
    let sessionId = req.sessionId;
    let messageId: string | null = null;
    let adapterDone = false;
    const endText = (): AgUiEvent | null => {
      if (!messageId) return null;
      const e: AgUiEvent = { type: EventType.TEXT_MESSAGE_END, messageId };
      messageId = null;
      return e;
    };
    const finished = (): AgUiEvent => ({
      type: EventType.RUN_FINISHED,
      threadId,
      runId,
      result: { sessionId: sessionId ?? null, stats: { ...run.stats }, aborted: signal.aborted },
    });
    try {
      yield { type: EventType.RUN_STARTED, threadId, runId };
      if (signal.aborted) {
        yield finished();
        return;
      }
      const ownership = await (deps.ensureMcp ?? ensureMcpOwnership)();
      if (!ownership.ok) {
        yield { type: EventType.RUN_ERROR, message: ownership.reason, code: "mcp_callback" };
        return;
      }
      if (signal.aborted) {
        yield finished();
        return;
      }
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vault-agent-run-"));
      cwd = dir;
      if (releasing) removeCwd();
      if (signal.aborted) {
        yield finished();
        return;
      }
      adapterIt = adapter
        .run({
          model: req.model,
          prompt: composePrompt({
            mentionBlock: req.mentionBlock ?? "",
            texts: req.attachments.filter(a => a.kind === "text"),
            message: req.message,
          }),
          images: req.attachments.filter(a => a.kind === "image").map(({ mime, data }) => ({ mime, data })),
          systemPrompt: buildSystemPrompt(req.vault),
          sessionId: req.sessionId,
          mcp: { url: `${mcpBaseUrl()}/api/agent/mcp`, token: run.token },
          binary,
          signal,
          cwd: dir,
          processes,
        })
        [Symbol.asyncIterator]();
      const bus = run.events()[Symbol.asyncIterator]();
      const onAdapterDone = () => {
        adapterDone = true;
        run.close();
      };
      for await (const item of merge(adapterIt, bus, onAdapterDone, signal)) {
        if (item.from === "bus") {
          yield item.event;
          continue;
        }
        const e = item.event;
        switch (e.type) {
          case "text":
            if (!e.delta) break;
            if (!messageId) {
              messageId = randomUUID();
              yield { type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" };
            }
            yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: e.delta };
            break;
          case "text_end": {
            const end = endText();
            if (end) yield end;
            break;
          }
          case "usage":
            run.stats.inputTokens = (run.stats.inputTokens ?? 0) + e.inputTokens;
            run.stats.outputTokens = (run.stats.outputTokens ?? 0) + e.outputTokens;
            break;
          case "session":
            sessionId = e.sessionId;
            registerConversation(req.vault, e.sessionId, seen);
            break;
          case "error": {
            const end = endText();
            if (end) yield end;
            yield { type: EventType.RUN_ERROR, message: e.message, code: e.code };
            return;
          }
        }
      }
      const end = endText();
      if (end) yield end;
      yield finished();
    } catch (err) {
      const end = endText();
      if (end) yield end;
      const message = trimErrorMessage(err instanceof Error ? err.message : String(err)) || "Run failed";
      yield { type: EventType.RUN_ERROR, message, code: "unknown" };
    } finally {
      // Abort first so the CLI process is killed, then let the generator unwind.
      run.abort.abort();
      if (adapterIt && !adapterDone) void Promise.resolve(adapterIt.return?.()).catch(() => {});
      await release();
    }
  }

  const gen = body();
  return {
    released,
    [Symbol.asyncIterator]() {
      return {
        next: () => gen.next(),
        // return() on a generator that never started skips its finally: release explicitly.
        return: async (value?: unknown) => {
          const r = await gen.return(value as undefined);
          await release();
          return r;
        },
      };
    },
  };
}
