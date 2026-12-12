import { VAULT_TOOL_NAMES } from "@/lib/agent/mcp-server";
import type { ProcessTracker } from "@/lib/agent/process-tracker";

export interface EngineRunInput {
  model: string;
  prompt: string;
  images: { mime: string; data: Buffer }[];
  systemPrompt: string;
  /** Claude session_id / Codex thread_id from a previous `session` event (multi-turn). */
  sessionId?: string;
  /** Our HTTP MCP endpoint and the per-run bearer token. The only way the agent reaches the vault. */
  mcp: { url: string; token: string };
  /** Absolute CLI path, from `EngineInfo.binary`. */
  binary: string;
  signal: AbortSignal;
  /**
   * Empty working directory for the CLI. Used by Codex. Claude ignores it and
   * uses a stable app-owned dir instead, because Claude `resume` only finds a
   * session from the same cwd (spike 2).
   */
  cwd: string;
  /** The run's CLI processes: the runner frees the slot only after they have exited. */
  processes?: ProcessTracker;
}

/** `forbidden_tool`: the CLI used a tool other than our vault MCP tools (tripwire; run aborted). */
export type AdapterErrorCode = "auth" | "quota" | "exit" | "forbidden_tool" | "unknown";

export type AdapterEvent =
  | { type: "text"; delta: string }
  | { type: "text_end" } // end of one assistant text block
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "session"; sessionId: string } // Claude session_id / Codex thread_id
  | { type: "error"; message: string; code: AdapterErrorCode };

export interface EngineAdapter {
  run(input: EngineRunInput): AsyncIterable<AdapterEvent>;
}

/** MCP server name the CLIs see; tools appear to Claude as `mcp__vault__<tool>`. */
export const MCP_SERVER_NAME = "vault";
export { VAULT_TOOL_NAMES };

const MAX_ERROR_CHARS = 500;

/**
 * Claude session_id (UUIDv4) and Codex thread_id (UUIDv7) are both UUIDs.
 * The id comes from the client and ends up on the CLI command line
 * (`codex exec resume <id>`, `claude --resume <id>`), so anything else, e.g.
 * `--enable=shell_tool`, must be rejected before a process is started.
 */
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidSessionId(id: unknown): id is string {
  return typeof id === "string" && SESSION_ID_RE.test(id);
}

/** Error event for a rejected `sessionId`, or null when it is absent or valid. */
export function sessionIdError(sessionId: string | undefined): AdapterEvent | null {
  if (sessionId === undefined || isValidSessionId(sessionId)) return null;
  return { type: "error", message: "Invalid sessionId", code: "unknown" };
}

/** Error for a built-in tool the CLI must never use. The adapter stops the run after yielding it. */
export function forbiddenToolError(what: string): AdapterEvent {
  return {
    type: "error",
    message: trimErrorMessage(`Agent used a disallowed tool (${what}); stopped.`),
    code: "forbidden_tool",
  };
}

/** Best-effort classification of an error message from a CLI or provider. */
export function classifyError(message: string): "auth" | "quota" | "unknown" {
  if (/\b(401|403)\b|unauthori[sz]ed|authenticat|invalid (api|x-api) key|api key|\/login|not logged in|forbidden|oauth|credential/i.test(message)) {
    return "auth";
  }
  if (/\b429\b|rate.?limit|quota|usage limit|billing|credit balance|insufficient|too many requests/i.test(message)) {
    return "quota";
  }
  return "unknown";
}

/** Shortens CLI error text (stderr can be long) for the UI. */
export function trimErrorMessage(message: string): string {
  const s = message.trim();
  return s.length > MAX_ERROR_CHARS ? `${s.slice(0, MAX_ERROR_CHARS)}…` : s;
}

/** Error raised by the adapter itself (process exit, spawn failure, thrown SDK error). */
export function thrownError(err: unknown): AdapterEvent {
  const message = trimErrorMessage(err instanceof Error ? err.message : String(err)) || "CLI failed";
  const code = classifyError(message);
  return { type: "error", message, code: code === "unknown" ? "exit" : code };
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
