import { spawn } from "node:child_process";
import { query, type Options, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { UnsafeDirError, ensurePrivateDir, planPath, privateDirPlan, type PrivateDirPlan } from "@/lib/agent/adapters/safe-dir";
import {
  MCP_SERVER_NAME,
  isValidSessionId,
  sessionIdError,
  VAULT_TOOL_NAMES,
  classifyError,
  forbiddenToolError,
  isRecord,
  num,
  thrownError,
  trimErrorMessage,
  type AdapterErrorCode,
  type AdapterEvent,
  type EngineAdapter,
  type EngineRunInput,
} from "@/lib/agent/adapters/types";

/** Pre-approved tools: our 7 MCP tools, nothing else. */
export const CLAUDE_ALLOWED_TOOLS = VAULT_TOOL_NAMES.map((n) => `mcp__${MCP_SERVER_NAME}__${n}`);

/**
 * Enough model round-trips for the tool budget (≤ 8 reads + map/search/outline/
 * neighbors/sources/open_note) plus the final answer. The spike used 12.
 */
export const CLAUDE_MAX_TURNS = 16;

/**
 * Env var carrying the per-run MCP bearer token. The SDK passes `mcpServers`
 * on argv (`--mcp-config <json>`, visible in `ps`), so the header only holds
 * a `${VAULT_MCP_TOKEN}` reference; Claude Code expands it from the child env
 * (verified against CLI 2.1.319: the stub MCP server received the expanded value).
 */
export const CLAUDE_MCP_TOKEN_ENV = "VAULT_MCP_TOKEN";

/** Env vars the Claude child must not inherit (secrets meant for other engines). */
const STRIPPED_ENV = ["AGENT_CODEX_PROVIDER_AUTHORIZATION", "VAULT_AGENT_PROVIDER_AUTHZ", CLAUDE_MCP_TOKEN_ENV];

/** Files that must not be planted in the Claude cwd. */
export const CLAUDE_CWD_FORBIDDEN = ["CLAUDE.md", ".mcp.json", ".claude"];

/**
 * Stable, empty, app-owned cwd. Claude stores sessions under
 * `~/.claude/projects/<sanitized cwd>/` and `resume` only finds a session from
 * the same cwd, so this must not change between turns (spike 2).
 */
export function claudeCwdPlan(env: Record<string, string | undefined> = process.env): PrivateDirPlan {
  return privateDirPlan(env.AGENT_CLAUDE_CWD, ["vault-agent", "claude-cwd"], env);
}

export function claudeCwd(env: Record<string, string | undefined> = process.env): string {
  return planPath(claudeCwdPlan(env));
}

export function claudeEnv(base: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, CLAUDE_AGENT_SDK_CLIENT_APP: "obsidian-lens/agent" };
  for (const k of STRIPPED_ENV) delete env[k];
  return env;
}

/**
 * Builds the exact `query()` options verified in spike 2: no built-in tools,
 * no user/project settings, only our HTTP MCP server, everything not
 * pre-approved denied without a prompt.
 */
export function buildClaudeOptions(
  input: EngineRunInput,
  extra: { abortController: AbortController; cwd: string; env?: Record<string, string | undefined> },
): Options {
  if (input.sessionId !== undefined && !isValidSessionId(input.sessionId)) throw new Error("invalid sessionId");
  return {
    pathToClaudeCodeExecutable: input.binary,
    cwd: extra.cwd,
    model: input.model,
    systemPrompt: input.systemPrompt,
    settingSources: [],
    strictMcpConfig: true,
    tools: [],
    allowedTools: [...CLAUDE_ALLOWED_TOOLS],
    permissionMode: "dontAsk",
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: "http",
        url: input.mcp.url,
        // Literal `${…}`: expanded by Claude Code from env, keeps the token off argv.
        headers: { Authorization: `Bearer \${${CLAUDE_MCP_TOKEN_ENV}}` },
      },
    },
    maxTurns: CLAUDE_MAX_TURNS,
    includePartialMessages: true,
    abortController: extra.abortController,
    env: { ...claudeEnv(extra.env ?? process.env), [CLAUDE_MCP_TOKEN_ENV]: input.mcp.token },
    // Our own spawn so the run's tracker holds the child: the run slot is freed only once it exits.
    // `signal` is the SDK's forwarded signal (aborts after its stdin-EOF grace window).
    // stderr is inherited: with a custom spawn the SDK reads only stdin/stdout, and an unread pipe could block the CLI.
    spawnClaudeCodeProcess: (o) => {
      const child = spawn(o.command, o.args, {
        cwd: o.cwd,
        env: o.env as NodeJS.ProcessEnv,
        signal: o.signal,
        stdio: ["pipe", "pipe", "inherit"],
        windowsHide: true,
      });
      input.processes?.track(child);
      return child;
    },
    ...(input.sessionId ? { resume: input.sessionId } : {}),
  };
}

/** Per-run mapper state: once partial stream events arrive, full assistant text is not re-emitted. */
export interface ClaudeMapState {
  partial: boolean;
  inText: boolean;
  errored: boolean;
}

export function createClaudeMapState(): ClaudeMapState {
  return { partial: false, inText: false, errored: false };
}

const AUTH_ERRORS = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "account_on_hold",
  "verification_required",
  "cloud_credential_error",
]);
const QUOTA_ERRORS = new Set(["billing_error", "rate_limit"]);

function assistantErrorCode(kind: string, message: string): AdapterErrorCode {
  if (AUTH_ERRORS.has(kind)) return "auth";
  if (QUOTA_ERRORS.has(kind)) return "quota";
  return classifyError(message);
}

function textBlocks(message: unknown): string[] {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content
    .filter((b): b is { type: "text"; text: string } => isRecord(b) && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text);
}

/** Prefix every allowed tool name carries (`mcp__vault__<tool>`). */
export const CLAUDE_TOOL_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

/**
 * Tripwire: name of a tool-use block that is not one of our vault MCP tools
 * (built-in Bash/Read/WebSearch, another MCP server, a server-side tool), or
 * null. `tools: []` + `strictMcpConfig` should make this impossible.
 */
export function forbiddenClaudeToolUse(block: unknown): string | null {
  if (!isRecord(block)) return null;
  if (block.type === "server_tool_use") return typeof block.name === "string" ? block.name : "server_tool_use";
  if (block.type !== "tool_use") return null;
  const name = typeof block.name === "string" ? block.name : "";
  return name.startsWith(CLAUDE_TOOL_PREFIX) ? null : name || "tool_use";
}

/**
 * Maps one `SDKMessage` to adapter events. Pure apart from the optional
 * per-run `state`. Tool use / tool result messages map to nothing: the MCP
 * route owns tool events.
 */
export function mapClaudeMessage(msg: unknown, state: ClaudeMapState = createClaudeMapState()): AdapterEvent[] {
  if (!isRecord(msg)) return [];
  // Sub-agent frames (none expected: built-in tools are off).
  if (typeof msg.parent_tool_use_id === "string") return [];

  switch (msg.type) {
    case "system":
      if (msg.subtype === "init" && typeof msg.session_id === "string") {
        return [{ type: "session", sessionId: msg.session_id }];
      }
      return [];

    case "stream_event": {
      const evt = msg.event;
      if (!isRecord(evt)) return [];
      if (evt.type === "content_block_start") {
        const bad = forbiddenClaudeToolUse(evt.content_block);
        if (bad) {
          state.errored = true;
          return [forbiddenToolError(bad)];
        }
      }
      if (evt.type === "content_block_delta" && isRecord(evt.delta) && evt.delta.type === "text_delta") {
        state.partial = true;
        const text = typeof evt.delta.text === "string" ? evt.delta.text : "";
        if (!text) return [];
        state.inText = true;
        return [{ type: "text", delta: text }];
      }
      if (evt.type === "content_block_stop" && state.inText) {
        state.inText = false;
        return [{ type: "text_end" }];
      }
      return [];
    }

    case "assistant": {
      const blocks = isRecord(msg.message) && Array.isArray(msg.message.content) ? msg.message.content : [];
      for (const b of blocks) {
        const bad = forbiddenClaudeToolUse(b);
        if (bad) {
          state.errored = true;
          return [forbiddenToolError(bad)];
        }
      }
      const texts = textBlocks(msg.message);
      if (typeof msg.error === "string") {
        state.errored = true;
        const message = trimErrorMessage(texts.join("\n")) || msg.error;
        return [{ type: "error", message, code: assistantErrorCode(msg.error, message) }];
      }
      // Already streamed via stream_event deltas.
      if (state.partial) return [];
      return texts.filter(Boolean).flatMap((t): AdapterEvent[] => [{ type: "text", delta: t }, { type: "text_end" }]);
    }

    case "result": {
      const out: AdapterEvent[] = [];
      if (isRecord(msg.usage)) {
        const u = msg.usage;
        out.push({
          type: "usage",
          // Claude reports cache reads/writes separately; sum them so the total is
          // comparable with Codex, whose input_tokens include cached tokens.
          inputTokens: num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens),
          outputTokens: num(u.output_tokens),
        });
      }
      const failed = msg.is_error === true || msg.subtype !== "success";
      if (failed && !state.errored) {
        state.errored = true;
        const errors = Array.isArray(msg.errors) ? msg.errors.filter((e) => typeof e === "string") : [];
        const raw = (typeof msg.result === "string" && msg.result) || errors.join("; ") || String(msg.subtype ?? "error");
        const message = trimErrorMessage(raw);
        out.push({ type: "error", message, code: classifyError(message) });
      }
      return out;
    }

    default:
      return [];
  }
}

/** String when there are no images; otherwise one user message carrying text + base64 image blocks. */
export function buildClaudePrompt(input: Pick<EngineRunInput, "prompt" | "images">): string | AsyncIterable<SDKUserMessage> {
  if (input.images.length === 0) return input.prompt;
  const message: SDKUserMessage = {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        { type: "text", text: input.prompt },
        ...input.images.map((img) => ({
          type: "image" as const,
          source: {
            type: "base64" as const,
            media_type: img.mime as "image/png" | "image/jpeg" | "image/webp",
            data: img.data.toString("base64"),
          },
        })),
      ],
    },
  };
  return (async function* () {
    yield message;
  })();
}

type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options?: Options }) => Query | AsyncIterable<unknown>;

export function createClaudeAdapter(deps: { query?: QueryFn; env?: Record<string, string | undefined> } = {}): EngineAdapter {
  const queryFn: QueryFn = deps.query ?? query;
  return {
    async *run(input) {
      if (input.signal.aborted) return;
      const badSession = sessionIdError(input.sessionId);
      if (badSession) {
        yield badSession;
        return;
      }
      const env = deps.env ?? process.env;
      let cwd: string;
      try {
        cwd = await ensurePrivateDir(claudeCwdPlan(env), { forbid: CLAUDE_CWD_FORBIDDEN });
      } catch (err) {
        const message = err instanceof UnsafeDirError ? err.message : `Could not create working directory: ${(err as Error).message}`;
        yield { type: "error", message, code: "exit" };
        return;
      }
      // Cancelled while the directory was being prepared: never start the CLI.
      if (input.signal.aborted) return;
      const abortController = new AbortController();
      const onAbort = () => abortController.abort();
      input.signal.addEventListener("abort", onAbort, { once: true });
      const state = createClaudeMapState();
      let q: ReturnType<QueryFn> | undefined;
      let finished = false;
      try {
        q = queryFn({ prompt: buildClaudePrompt(input), options: buildClaudeOptions(input, { abortController, cwd, env }) });
        let tripped = false;
        outer: for await (const msg of q) {
          for (const e of mapClaudeMessage(msg, state)) {
            yield e;
            if (e.type === "error" && e.code === "forbidden_tool") {
              tripped = true;
              break outer;
            }
          }
        }
        // On the tripwire `finished` stays false so `finally` kills the CLI.
        finished = !tripped;
      } catch (err) {
        finished = true;
        if (!input.signal.aborted && !state.errored) yield thrownError(err);
      } finally {
        input.signal.removeEventListener("abort", onAbort);
        // Consumer stopped early (or aborted): kill the CLI process.
        if (!finished) {
          abortController.abort();
          if (q && "close" in q && typeof q.close === "function") q.close();
        }
      }
    },
  };
}

export const claudeAdapter: EngineAdapter = createClaudeAdapter();
