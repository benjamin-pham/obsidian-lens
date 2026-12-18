import {
  MCP_SERVER_NAME,
  VAULT_TOOL_NAMES,
  classifyError,
  forbiddenToolError,
  isRecord,
  isValidSessionId,
  num,
  trimErrorMessage,
  type AdapterEvent,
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
