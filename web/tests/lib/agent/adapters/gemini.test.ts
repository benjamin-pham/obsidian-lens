import { describe, expect, it } from "vitest";
import {
  GEMINI_DENIED_PERMISSIONS,
  buildGeminiArgs,
  buildGeminiMcpConfig,
  buildGeminiPrompt,
  buildGeminiSettings,
  createGeminiMapState,
  geminiEnv,
  isAllowedVaultTool,
  mapAgyEvent,
} from "@/lib/agent/adapters/gemini";
import { MCP_SERVER_NAME, VAULT_TOOL_NAMES, forbiddenToolError } from "@/lib/agent/adapters/types";

describe("buildGeminiMcpConfig", () => {
  it("builds vault HTTP MCP server config with bearer auth header", () => {
    expect(buildGeminiMcpConfig({ url: "http://127.0.0.1:3000/api/agent/mcp", token: "tok" })).toEqual({
      mcpServers: {
        vault: {
          serverUrl: "http://127.0.0.1:3000/api/agent/mcp",
          headers: { Authorization: "Bearer tok" },
        },
      },
    });
  });
});

describe("buildGeminiSettings", () => {
  it("enforces read-only vault-only permissions and trusted workspace", () => {
    const settings = buildGeminiSettings("/tmp/run-1");
    expect(settings).toEqual({
      agentMode: "",
      toolPermission: "request-review",
      disableSlashCommands: true,
      trustedWorkspaces: ["/tmp/run-1"],
      permissions: {
        allow: VAULT_TOOL_NAMES.map((t) => `mcp(${MCP_SERVER_NAME}/${t})`),
        deny: GEMINI_DENIED_PERMISSIONS,
      },
    });
    expect((settings.permissions as { allow: string[] }).allow).toHaveLength(7);
    expect(GEMINI_DENIED_PERMISSIONS).toEqual([
      "command(*)",
      "write_file(*)",
      "read_file(*)",
      "read_url(*)",
      "execute_url(*)",
    ]);
  });
});

describe("buildGeminiArgs", () => {
  it("builds stream-json args without --conversation when sessionId is absent", () => {
    const args = buildGeminiArgs({ model: "gemini-4-hydrogen-medium" }, "/tmp/run-1/agy-settings.json");
    expect(args).toEqual([
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--model",
      "gemini-4-hydrogen-medium",
      "--no-server",
      "--disable-slash-commands",
      "--settings",
      "/tmp/run-1/agy-settings.json",
    ]);
  });

  it("appends --conversation <uuid> when sessionId is present", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const args = buildGeminiArgs(
      { model: "gemini-4-neon-medium", sessionId: uuid },
      "/tmp/run-1/agy-settings.json",
    );
    expect(args.slice(-2)).toEqual(["--conversation", uuid]);
  });

  it("throws when sessionId is invalid", () => {
    expect(() =>
      buildGeminiArgs({ model: "gemini-4-neon-medium", sessionId: "--enable=shell" }, "/tmp/run-1/agy-settings.json"),
    ).toThrow();
    expect(() =>
      buildGeminiArgs({ model: "gemini-4-neon-medium", sessionId: "" }, "/tmp/run-1/agy-settings.json"),
    ).toThrow();
  });
});

describe("buildGeminiPrompt", () => {
  it("prepends systemPrompt on the first turn and omits it on resumed turns", () => {
    expect(
      buildGeminiPrompt({
        prompt: "Summarize note A",
        systemPrompt: "Vault only.",
      }),
    ).toBe("Vault only.\n\n---\n\nSummarize note A");

    expect(
      buildGeminiPrompt({
        prompt: "Follow up",
        systemPrompt: "Vault only.",
        sessionId: "123e4567-e89b-12d3-a456-426614174000",
      }),
    ).toBe("Follow up");
  });

  it("returns raw prompt when systemPrompt is empty", () => {
    expect(buildGeminiPrompt({ prompt: "Hello", systemPrompt: "" })).toBe("Hello");
  });
});

describe("geminiEnv", () => {
  it("strips other engines' secrets while preserving PATH, HOME, and USERPROFILE", () => {
    const out = geminiEnv({
      PATH: "/usr/bin",
      HOME: "/home/u",
      USERPROFILE: "C:\\Users\\u",
      AGENT_CODEX_PROVIDER_AUTHORIZATION: "Bearer codex-secret",
      VAULT_AGENT_PROVIDER_AUTHZ: "Bearer authz-secret",
      VAULT_MCP_TOKEN: "mcp-secret",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      OPENAI_API_KEY: "sk-openai-secret",
      CUSTOM_KEEP: "ok",
    });
    expect(out).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/u",
      USERPROFILE: "C:\\Users\\u",
      CUSTOM_KEEP: "ok",
    });
  });
});

describe("isAllowedVaultTool", () => {
  it("allows only canonical vault tool names and rejects everything else", () => {
    expect(isAllowedVaultTool("vault_map")).toBe(true);
    expect(isAllowedVaultTool("vault/vault_map")).toBe(true);
    expect(isAllowedVaultTool("vault__vault_map")).toBe(true);
    expect(isAllowedVaultTool("mcp__vault__vault_map")).toBe(true);

    expect(isAllowedVaultTool("run_command")).toBe(false);
    expect(isAllowedVaultTool("read_file")).toBe(false);
    expect(isAllowedVaultTool("other/vault_map")).toBe(false);
    expect(isAllowedVaultTool("")).toBe(false);
  });
});

describe("mapAgyEvent", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";

  it("maps init conversation_id to a single session event", () => {
    const state = createGeminiMapState();
    expect(mapAgyEvent({ event: "init", conversation_id: uuid }, state)).toEqual([
      { type: "session", sessionId: uuid },
    ]);
    expect(mapAgyEvent({ event: "init", conversation_id: uuid }, state)).toEqual([]);
  });

  it("streams agent_response text_delta and closes with text_end on DONE", () => {
    const state = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "agent_response", state: "ACTIVE", text_delta: "Hi " },
        },
        state,
      ),
    ).toEqual([{ type: "text", delta: "Hi " }]);

    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "agent_response", state: "DONE", text_delta: "there" },
        },
        state,
      ),
    ).toEqual([{ type: "text", delta: "there" }, { type: "text_end" }]);
  });

  it("suppresses allowed vault tool step_updates and trips on disallowed tools or subagents", () => {
    const s1 = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "tool", tool_name: "vault/search_vault" },
        },
        s1,
      ),
    ).toEqual([]);
    expect(s1.errored).toBe(false);

    const s2 = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "tool", tool_name: "run_command" },
        },
        s2,
      ),
    ).toEqual([forbiddenToolError("run_command")]);
    expect(s2.errored).toBe(true);

    const s3 = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "tool", tool_info: { name: "write_file" } },
        },
        s3,
      ),
    ).toEqual([forbiddenToolError("write_file")]);
    expect(s3.errored).toBe(true);

    const s4 = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "step_update",
          step_update: { step_type: "agent_response", subagent_info: { name: "helper" } },
        },
        s4,
      ),
    ).toEqual([forbiddenToolError("subagent")]);
    expect(s4.errored).toBe(true);
  });

  it("maps result SUCCESS after deltas to usage only (no duplicate response)", () => {
    const state = createGeminiMapState();
    mapAgyEvent({ event: "init", conversation_id: uuid }, state);
    mapAgyEvent(
      {
        event: "step_update",
        step_update: { step_type: "agent_response", state: "ACTIVE", text_delta: "Hi " },
      },
      state,
    );
    mapAgyEvent(
      {
        event: "step_update",
        step_update: { step_type: "agent_response", state: "DONE", text_delta: "there" },
      },
      state,
    );

    expect(
      mapAgyEvent(
        {
          event: "result",
          result: {
            status: "SUCCESS",
            conversation_id: uuid,
            response: "Hi there",
            usage: { input_tokens: 120, output_tokens: 14 },
          },
        },
        state,
      ),
    ).toEqual([{ type: "usage", inputTokens: 120, outputTokens: 14 }]);
  });

  it("maps result SUCCESS with no prior deltas to text, text_end, and usage", () => {
    const state = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "result",
          result: {
            status: "SUCCESS",
            conversation_id: uuid,
            response: "Fallback answer",
            usage: { input_tokens: 50, output_tokens: 10 },
          },
        },
        state,
      ),
    ).toEqual([
      { type: "session", sessionId: uuid },
      { type: "text", delta: "Fallback answer" },
      { type: "text_end" },
      { type: "usage", inputTokens: 50, outputTokens: 10 },
    ]);
  });

  it("maps result ERROR to classified error and avoids duplicate errors", () => {
    const state = createGeminiMapState();
    expect(
      mapAgyEvent(
        {
          event: "result",
          result: {
            status: "ERROR",
            error: "authentication required",
          },
        },
        state,
      ),
    ).toEqual([{ type: "error", message: "authentication required", code: "auth" }]);

    // Subsequent error result when already errored produces no second error.
    expect(
      mapAgyEvent(
        {
          event: "result",
          result: {
            status: "ERROR",
            error: "ignored follow-up",
          },
        },
        state,
      ),
    ).toEqual([]);
  });

  it("ignores non-record and unknown events", () => {
    expect(mapAgyEvent(null)).toEqual([]);
    expect(mapAgyEvent("bad")).toEqual([]);
    expect(mapAgyEvent({ event: "heartbeat" })).toEqual([]);
  });
});
