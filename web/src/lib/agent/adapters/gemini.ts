import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  MCP_SERVER_NAME,
  VAULT_TOOL_NAMES,
  classifyError,
  forbiddenToolError,
  isRecord,
  isValidSessionId,
  num,
  sessionIdError,
  thrownError,
  trimErrorMessage,
  type AdapterEvent,
  type EngineAdapter,
  type EngineRunInput,
} from "@/lib/agent/adapters/types";

/** Tool categories unconditionally denied to `agy` via `--settings` (`Deny > Ask > Allow`). */
export const GEMINI_DENIED_PERMISSIONS: readonly string[] = [
  "command(*)",
  "write_file(*)",
  "read_file(*)",
  "read_url(*)",
  "execute_url(*)",
];

/** Env vars stripped from the `agy` child so secrets meant for other engines do not leak. */
const STRIPPED_ENV = [
  "AGENT_CODEX_PROVIDER_AUTHORIZATION",
  "VAULT_AGENT_PROVIDER_AUTHZ",
  "VAULT_MCP_TOKEN",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
] as const;

const ALLOWED_VAULT_TOOLS = new Set<string>(
  VAULT_TOOL_NAMES.flatMap((t) => [
    t,
    `${MCP_SERVER_NAME}/${t}`,
    `${MCP_SERVER_NAME}__${t}`,
    `mcp__${MCP_SERVER_NAME}__${t}`,
  ]),
);

/** Builds the per-run `.agents/mcp_config.json` pointing solely at our HTTP vault MCP server. */
export function buildGeminiMcpConfig(
  mcp: EngineRunInput["mcp"],
): { mcpServers: Record<string, { serverUrl: string; headers: Record<string, string> }> } {
  return {
    mcpServers: {
      [MCP_SERVER_NAME]: {
        serverUrl: mcp.url,
        headers: { Authorization: `Bearer ${mcp.token}` },
      },
    },
  };
}

/** Builds the per-run `agy-settings.json` locking permissions to the 7 read-only vault MCP tools. */
export function buildGeminiSettings(cwd: string): Record<string, unknown> {
  return {
    agentMode: "",
    toolPermission: "request-review",
    disableSlashCommands: true,
    trustedWorkspaces: [cwd],
    permissions: {
      allow: VAULT_TOOL_NAMES.map((t) => `mcp(${MCP_SERVER_NAME}/${t})`),
      deny: [...GEMINI_DENIED_PERMISSIONS],
    },
  };
}

/** Builds `agy` CLI argv for headless `stream-json` execution; rejects invalid `sessionId`. */
export function buildGeminiArgs(
  input: Pick<EngineRunInput, "model" | "sessionId">,
  settingsPath: string,
): string[] {
  if (input.sessionId !== undefined && !isValidSessionId(input.sessionId)) {
    throw new Error("Invalid sessionId");
  }
  return [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--model",
    input.model,
    "--no-server",
    "--disable-slash-commands",
    "--settings",
    settingsPath,
    ...(input.sessionId ? ["--conversation", input.sessionId] : []),
  ];
}

/** Prepends `systemPrompt` on the first turn only; resumed turns send raw `prompt`. */
export function buildGeminiPrompt(input: Pick<EngineRunInput, "prompt" | "systemPrompt" | "sessionId">): string {
  if (input.sessionId || !input.systemPrompt) return input.prompt;
  return `${input.systemPrompt}\n\n---\n\n${input.prompt}`;
}

/** Copies `base` env while stripping secrets belonging to other engines/MCP tokens. */
export function geminiEnv(base: Record<string, string | undefined>): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base };
  for (const k of STRIPPED_ENV) delete env[k];
  return env;
}

/** Returns true only for the 7 vault MCP tools in canonical `agy` / MCP naming forms. */
export function isAllowedVaultTool(toolName: string): boolean {
  return ALLOWED_VAULT_TOOLS.has(toolName);
}

/** Per-run state for `mapAgyEvent` to deduplicate sessions, fallback text, and errors. */
export interface GeminiMapState {
  sawSession: boolean;
  sawDelta: boolean;
  inText: boolean;
  errored: boolean;
}

/** Creates initial per-run mapper state for `mapAgyEvent`. */
export function createGeminiMapState(): GeminiMapState {
  return { sawSession: false, sawDelta: false, inText: false, errored: false };
}

function resolveMcpCall(su: Record<string, unknown>): { allowed: boolean; label: string } {
  const params = isRecord(su.tool_info) && isRecord(su.tool_info.parameters) ? su.tool_info.parameters : null;
  if (!params) return { allowed: false, label: "call_mcp_tool" };
  const server = typeof params.ServerName === "string" ? params.ServerName : "";
  const tool = typeof params.ToolName === "string" ? params.ToolName : "";
  if (server === MCP_SERVER_NAME && VAULT_TOOL_NAMES.includes(tool as (typeof VAULT_TOOL_NAMES)[number])) {
    return { allowed: true, label: `${server}/${tool}` };
  }
  const detail = server || tool ? `${server || "?"}/${tool || "?"}` : "call_mcp_tool";
  return { allowed: false, label: detail === "call_mcp_tool" ? detail : `call_mcp_tool:${detail}` };
}

function mapStepUpdate(su: Record<string, unknown>, state: GeminiMapState): AdapterEvent[] {
  if (su.subagent_info) {
    state.errored = true;
    return [forbiddenToolError("subagent")];
  }
  if (su.step_type === "tool") {
    const toolName =
      typeof su.tool_name === "string" && su.tool_name
        ? su.tool_name
        : isRecord(su.tool_info) && typeof su.tool_info.name === "string"
          ? su.tool_info.name
          : "";
    if (toolName === "call_mcp_tool") {
      const mcp = resolveMcpCall(su);
      if (!mcp.allowed) {
        state.errored = true;
        return [forbiddenToolError(mcp.label)];
      }
      return [];
    }
    if (!isAllowedVaultTool(toolName)) {
      state.errored = true;
      return [forbiddenToolError(toolName || "unknown")];
    }
    return [];
  }
  if (su.step_type !== "agent_response") return [];
  const out: AdapterEvent[] = [];
  if (typeof su.text_delta === "string" && su.text_delta) {
    state.sawDelta = true;
    state.inText = true;
    out.push({ type: "text", delta: su.text_delta });
  }
  if (su.state === "DONE" && state.inText) {
    state.inText = false;
    out.push({ type: "text_end" });
  }
  return out;
}

function mapResultEvent(
  evt: Record<string, unknown>,
  res: Record<string, unknown>,
  state: GeminiMapState,
): AdapterEvent[] {
  const out: AdapterEvent[] = [];
  const convId =
    typeof res.conversation_id === "string" && res.conversation_id
      ? res.conversation_id
      : typeof evt.conversation_id === "string" && evt.conversation_id
        ? evt.conversation_id
        : "";
  if (convId && !state.sawSession) {
    state.sawSession = true;
    out.push({ type: "session", sessionId: convId });
  }
  if (res.status === "SUCCESS") {
    if (!state.sawDelta && typeof res.response === "string" && res.response) {
      out.push({ type: "text", delta: res.response }, { type: "text_end" });
    }
    if (isRecord(res.usage)) {
      out.push({
        type: "usage",
        inputTokens: num(res.usage.input_tokens),
        outputTokens: num(res.usage.output_tokens),
      });
    }
    return out;
  }
  if (!state.errored) {
    state.errored = true;
    const raw =
      typeof res.error === "string" && res.error
        ? res.error
        : isRecord(res.error) && typeof res.error.message === "string" && res.error.message
          ? res.error.message
          : typeof res.status === "string" && res.status
            ? res.status
            : "Gemini run failed";
    const message = trimErrorMessage(raw) || "Gemini run failed";
    out.push({ type: "error", message, code: classifyError(message) });
  }
  return out;
}

/** Maps one parsed `agy --output-format stream-json` NDJSON object to normalized `AdapterEvent`s. */
export function mapAgyEvent(evt: unknown, state: GeminiMapState = createGeminiMapState()): AdapterEvent[] {
  if (!isRecord(evt)) return [];
  if (isRecord(evt.step_update)) return mapStepUpdate(evt.step_update, state);
  if (isRecord(evt.result)) return mapResultEvent(evt, evt.result, state);
  const isInit = evt.event === "init" || evt.type === "init" || (evt.event === undefined && evt.type === undefined);
  if (isInit && typeof evt.conversation_id === "string" && evt.conversation_id && !state.sawSession) {
    state.sawSession = true;
    return [{ type: "session", sessionId: evt.conversation_id }];
  }
  return [];
}

/** Injectable runtime dependencies for `createGeminiAdapter` (primarily for unit tests). */
export interface GeminiAdapterDeps {
  spawn?: typeof spawn;
  env?: Record<string, string | undefined>;
}

const MAX_STDERR_BYTES = 4096;

/** Creates the `agy` CLI adapter using `stream-json` over stdin/stdout and per-run MCP/settings files. */
export function createGeminiAdapter(deps: GeminiAdapterDeps = {}): EngineAdapter {
  const spawnFn = deps.spawn ?? spawn;

  return {
    async *run(input: EngineRunInput): AsyncIterable<AdapterEvent> {
      if (input.signal.aborted) return;
      const sessErr = sessionIdError(input.sessionId);
      if (sessErr) {
        yield sessErr;
        return;
      }
      if (input.images.length > 0) {
        yield { type: "error", message: "Gemini does not support image attachments.", code: "unknown" };
        return;
      }

      const agentsDir = path.join(input.cwd, ".agents");
      const mcpConfigPath = path.join(agentsDir, "mcp_config.json");
      const settingsPath = path.join(input.cwd, "agy-settings.json");

      let child: ChildProcess | undefined;
      let onAbort: (() => void) | undefined;

      try {
        await fs.mkdir(agentsDir, { recursive: true, mode: 0o700 });
        await Promise.all([
          fs.writeFile(mcpConfigPath, JSON.stringify(buildGeminiMcpConfig(input.mcp)), { mode: 0o600 }),
          fs.writeFile(settingsPath, JSON.stringify(buildGeminiSettings(input.cwd)), { mode: 0o600 }),
        ]);

        if (input.signal.aborted) return;

        const args = buildGeminiArgs(input, settingsPath);
        const env = geminiEnv(deps.env ?? process.env) as NodeJS.ProcessEnv;

        try {
          child = spawnFn(input.binary, args, {
            cwd: input.cwd,
            env,
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
          });
        } catch (err) {
          yield thrownError(err);
          return;
        }

        input.processes?.track(child);

        let spawnErr: unknown = null;
        const closed = new Promise<number | null>((resolve) => {
          child!.once("error", (err) => {
            spawnErr = err;
            resolve(null);
          });
          child!.once("close", (code) => {
            resolve(code);
          });
        });

        onAbort = () => {
          try {
            child?.kill();
          } catch {}
        };
        input.signal.addEventListener("abort", onAbort, { once: true });

        const stderrDecoder = new StringDecoder("utf8");
        let stderrBuf = "";
        const appendStderr = (text: string) => {
          if (!text) return;
          stderrBuf += text;
          if (stderrBuf.length > MAX_STDERR_BYTES) stderrBuf = stderrBuf.slice(-MAX_STDERR_BYTES);
        };
        child.stderr?.on("data", (chunk: Buffer | string) => {
          appendStderr(typeof chunk === "string" ? chunk : stderrDecoder.write(chunk));
        });

        child.stdin?.on("error", () => {});
        const userMessage = JSON.stringify({ event: "user", message: { content: buildGeminiPrompt(input) } });
        child.stdin?.write(`${userMessage}\n`);
        child.stdin?.end();

        const state = createGeminiMapState();
        let tripped = false;
        const stdoutDecoder = new StringDecoder("utf8");
        let lineBuf = "";

        const processLine = (rawLine: string): AdapterEvent[] => {
          const trimmed = rawLine.trim();
          if (!trimmed) return [];
          let parsed: unknown;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            return [];
          }
          return mapAgyEvent(parsed, state);
        };

        if (child.stdout) {
          for await (const chunk of child.stdout) {
            if (tripped || input.signal.aborted) break;
            lineBuf += typeof chunk === "string" ? chunk : stdoutDecoder.write(chunk as Buffer);
            const lines = lineBuf.split(/\r?\n/);
            lineBuf = lines.pop() ?? "";
            for (const line of lines) {
              for (const ev of processLine(line)) {
                yield ev;
                if (ev.type === "error" && ev.code === "forbidden_tool") {
                  tripped = true;
                  try {
                    child.kill();
                  } catch {}
                  break;
                }
              }
              if (tripped || input.signal.aborted) break;
            }
            if (tripped || input.signal.aborted) break;
          }
        }

        if (!tripped && !input.signal.aborted) {
          lineBuf += stdoutDecoder.end();
        }

        if (!tripped && !input.signal.aborted && lineBuf) {
          for (const ev of processLine(lineBuf)) {
            yield ev;
            if (ev.type === "error" && ev.code === "forbidden_tool") {
              tripped = true;
              try {
                child.kill();
              } catch {}
              break;
            }
          }
        }

        const exitCode = await closed;
        appendStderr(stderrDecoder.end());
        if (!input.signal.aborted && !tripped && !state.errored) {
          if (spawnErr !== null) {
            yield thrownError(spawnErr);
          } else if (exitCode !== 0) {
            const msg = trimErrorMessage(stderrBuf) || `Gemini exited with code ${exitCode ?? "unknown"}`;
            const code = classifyError(msg);
            yield { type: "error", message: msg, code: code === "unknown" ? "exit" : code };
          }
        }
      } finally {
        if (onAbort) input.signal.removeEventListener("abort", onAbort);
        if (child && child.exitCode === null && child.signalCode === null) {
          try {
            child.kill();
          } catch {}
        }
        await Promise.all([
          fs.rm(mcpConfigPath, { force: true }).catch(() => {}),
          fs.rm(settingsPath, { force: true }).catch(() => {}),
        ]);
      }
    },
  };
}

/** Default Gemini (`agy`) adapter instance. */
export const geminiAdapter: EngineAdapter = createGeminiAdapter();
