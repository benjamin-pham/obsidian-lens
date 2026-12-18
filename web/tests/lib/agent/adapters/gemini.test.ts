import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import type { ChildProcess, spawn } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GEMINI_DENIED_PERMISSIONS,
  buildGeminiArgs,
  buildGeminiMcpConfig,
  buildGeminiPrompt,
  buildGeminiSettings,
  createGeminiAdapter,
  createGeminiMapState,
  geminiEnv,
  isAllowedVaultTool,
  mapAgyEvent,
} from "@/lib/agent/adapters/gemini";
import {
  MCP_SERVER_NAME,
  VAULT_TOOL_NAMES,
  forbiddenToolError,
  type AdapterEvent,
  type EngineRunInput,
} from "@/lib/agent/adapters/types";
import { createProcessTracker } from "@/lib/agent/process-tracker";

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

  it("allows call_mcp_tool for vault server tools and rejects other servers or tools", () => {
    expect(
      mapAgyEvent({
        event: "step_update",
        step_update: {
          step_type: "tool",
          tool_name: "call_mcp_tool",
          tool_info: { name: "call_mcp_tool", parameters: { ServerName: "vault", ToolName: "vault_map", Arguments: {} } },
        },
      }),
    ).toEqual([]);

    expect(
      mapAgyEvent({
        event: "step_update",
        step_update: {
          step_type: "tool",
          tool_name: "call_mcp_tool",
          tool_info: { name: "call_mcp_tool", parameters: { ServerName: "other", ToolName: "vault_map" } },
        },
      }),
    ).toEqual([{ type: "error", code: "forbidden_tool", message: "Agent used a disallowed tool (call_mcp_tool:other/vault_map); stopped." }]);

    expect(
      mapAgyEvent({
        event: "step_update",
        step_update: {
          step_type: "tool",
          tool_name: "call_mcp_tool",
          tool_info: { name: "call_mcp_tool", parameters: { ServerName: "vault", ToolName: "delete_all" } },
        },
      }),
    ).toEqual([{ type: "error", code: "forbidden_tool", message: "Agent used a disallowed tool (call_mcp_tool:vault/delete_all); stopped." }]);

    expect(
      mapAgyEvent({
        event: "step_update",
        step_update: { step_type: "tool", tool_name: "call_mcp_tool" },
      }),
    ).toEqual([{ type: "error", code: "forbidden_tool", message: "Agent used a disallowed tool (call_mcp_tool); stopped." }]);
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

interface FakeChild extends EventEmitter {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  pid: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  killed: boolean;
  kill: ReturnType<typeof vi.fn>;
}

function makeFakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 4242;
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.kill = vi.fn((sig?: NodeJS.Signals) => {
    child.killed = true;
    if (child.exitCode === null && child.signalCode === null) {
      child.signalCode = sig ?? "SIGTERM";
      queueMicrotask(() => {
        child.stdout.end();
        child.stderr.end();
        child.emit("exit", null, child.signalCode);
        child.emit("close", null, child.signalCode);
      });
    }
    return true;
  });
  return child;
}

async function collectEvents(iter: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const events: AdapterEvent[] = [];
  for await (const ev of iter) events.push(ev);
  return events;
}

describe("createGeminiAdapter", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  let cwd: string;

  beforeEach(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), "gemini-adapter-test-"));
  });

  afterEach(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  function makeInput(overrides: Partial<EngineRunInput> = {}): EngineRunInput {
    return {
      model: "gemini-4-hydrogen-medium",
      prompt: "Summarize note A",
      images: [],
      systemPrompt: "Vault only.",
      mcp: { url: "http://127.0.0.1:3000/api/agent/mcp", token: "secret-tok" },
      binary: "/usr/local/bin/agy",
      signal: new AbortController().signal,
      cwd,
      ...overrides,
    };
  }

  it("streams chunked CRLF NDJSON, ignores non-JSON noise, writes/cleans config files, and tracks child", async () => {
    const child = makeFakeChild();
    const processes = createProcessTracker();
    const trackSpy = vi.spyOn(processes, "track");

    let mcpConfigAtSpawn: string | null = null;
    let settingsAtSpawn: string | null = null;
    let stdinData = "";
    child.stdin.on("data", (chunk: Buffer) => {
      stdinData += chunk.toString("utf8");
    });

    const spawnMock = vi.fn(() => {
      void (async () => {
        mcpConfigAtSpawn = await fs.readFile(path.join(cwd, ".agents", "mcp_config.json"), "utf8");
        settingsAtSpawn = await fs.readFile(path.join(cwd, "agy-settings.json"), "utf8");

        child.stdout.write(`${JSON.stringify({ event: "init", conversation_id: uuid })}\n`);
        child.stdout.write("warning: something\n");
        const stepLine = JSON.stringify({
          event: "step_update",
          step_update: { step_type: "agent_response", state: "DONE", text_delta: "Hello vault" },
        });
        const splitAt = Math.floor(stepLine.length / 2);
        child.stdout.write(stepLine.slice(0, splitAt));
        await new Promise((r) => setTimeout(r, 5));
        child.stdout.write(`${stepLine.slice(splitAt)}\n`);
        child.stdout.write(
          `${JSON.stringify({
            event: "result",
            result: {
              status: "SUCCESS",
              conversation_id: uuid,
              response: "Hello vault",
              usage: { input_tokens: 100, output_tokens: 20 },
            },
          })}\r\n`,
        );
        child.stdout.end();
        child.stderr.end();
        child.exitCode = 0;
        child.emit("exit", 0, null);
        child.emit("close", 0, null);
      })();
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput({ processes })));

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(trackSpy).toHaveBeenCalledWith(child);
    expect(JSON.parse(mcpConfigAtSpawn!)).toEqual(
      buildGeminiMcpConfig({ url: "http://127.0.0.1:3000/api/agent/mcp", token: "secret-tok" }),
    );
    expect(JSON.parse(settingsAtSpawn!)).toEqual(buildGeminiSettings(cwd));
    expect(stdinData).toBe(
      `${JSON.stringify({ event: "user", message: { content: "Vault only.\n\n---\n\nSummarize note A" } })}\n`,
    );
    expect(child.stdin.writableEnded).toBe(true);

    expect(events).toEqual([
      { type: "session", sessionId: uuid },
      { type: "text", delta: "Hello vault" },
      { type: "text_end" },
      { type: "usage", inputTokens: 100, outputTokens: 20 },
    ]);

    await expect(fs.stat(path.join(cwd, ".agents", "mcp_config.json"))).rejects.toThrow();
    await expect(fs.stat(path.join(cwd, "agy-settings.json"))).rejects.toThrow();
  });

  it("trips on forbidden tool, kills child, stops reading further events, and cleans up", async () => {
    const child = makeFakeChild();
    const spawnMock = vi.fn(() => {
      queueMicrotask(() => {
        child.stdout.write(
          `${JSON.stringify({
            event: "step_update",
            step_update: { step_type: "tool", tool_name: "run_command" },
          })}\n`,
        );
        child.stdout.write(
          `${JSON.stringify({
            event: "step_update",
            step_update: { step_type: "agent_response", state: "DONE", text_delta: "should not appear" },
          })}\n`,
        );
      });
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput()));

    expect(events).toEqual([forbiddenToolError("run_command")]);
    expect(child.kill).toHaveBeenCalled();
    await expect(fs.stat(path.join(cwd, ".agents", "mcp_config.json"))).rejects.toThrow();
    await expect(fs.stat(path.join(cwd, "agy-settings.json"))).rejects.toThrow();
  });

  it("kills child and exits cleanly on AbortSignal without emitting error, and cleans up", async () => {
    const child = makeFakeChild();
    const ac = new AbortController();
    const spawnMock = vi.fn(() => {
      queueMicrotask(() => {
        child.stdout.write(
          `${JSON.stringify({
            event: "step_update",
            step_update: { step_type: "agent_response", state: "ACTIVE", text_delta: "Partial" },
          })}\n`,
        );
        setTimeout(() => ac.abort(), 5);
      });
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput({ signal: ac.signal })));

    expect(child.kill).toHaveBeenCalled();
    expect(events).toEqual([{ type: "text", delta: "Partial" }]);
    await expect(fs.stat(path.join(cwd, ".agents", "mcp_config.json"))).rejects.toThrow();
    await expect(fs.stat(path.join(cwd, "agy-settings.json"))).rejects.toThrow();
  });

  it("yields classified auth error on non-zero exit with stderr and cleans up", async () => {
    const child = makeFakeChild();
    const spawnMock = vi.fn(() => {
      queueMicrotask(() => {
        child.stderr.write("authentication required");
        child.stdout.end();
        child.stderr.end();
        child.exitCode = 1;
        child.emit("exit", 1, null);
        child.emit("close", 1, null);
      });
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput()));

    expect(events).toEqual([{ type: "error", code: "auth", message: "authentication required" }]);
    await expect(fs.stat(path.join(cwd, ".agents", "mcp_config.json"))).rejects.toThrow();
    await expect(fs.stat(path.join(cwd, "agy-settings.json"))).rejects.toThrow();
  });

  it("yields exit error on spawn ENOENT without unhandled rejection and cleans up", async () => {
    const child = makeFakeChild();
    const spawnMock = vi.fn(() => {
      queueMicrotask(() => {
        const err = Object.assign(new Error("spawn /usr/local/bin/agy ENOENT"), { code: "ENOENT" });
        child.stdout.end();
        child.stderr.end();
        child.emit("error", err);
      });
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput()));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "error", code: "exit" });
    expect((events[0] as { message: string }).message).toContain("ENOENT");
    await expect(fs.stat(path.join(cwd, ".agents", "mcp_config.json"))).rejects.toThrow();
    await expect(fs.stat(path.join(cwd, "agy-settings.json"))).rejects.toThrow();
  });

  it("rejects invalid sessionId and non-empty images before spawning", async () => {
    const spawnMock = vi.fn() as unknown as typeof spawn;
    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });

    const badSessionEvents = await collectEvents(adapter.run(makeInput({ sessionId: "--bad" })));
    expect(badSessionEvents).toEqual([{ type: "error", message: "Invalid sessionId", code: "unknown" }]);

    const badImageEvents = await collectEvents(
      adapter.run(makeInput({ images: [{ mime: "image/png", data: Buffer.from("png") }] })),
    );
    expect(badImageEvents).toEqual([
      { type: "error", message: "Gemini does not support image attachments.", code: "unknown" },
    ]);

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("decodes multi-byte UTF-8 sequences split across stdout Buffer chunks without replacement chars", async () => {
    const child = makeFakeChild();
    const payload = `${JSON.stringify({
      event: "step_update",
      step_update: { step_type: "agent_response", state: "DONE", text_delta: "Xin chào Việt Nam 😀" },
    })}\n`;
    const fullBuf = Buffer.from(payload, "utf8");
    // Split right in the middle of the 3-byte UTF-8 sequence for "ệ" (0xE1 0xBB 0x87).
    const splitIdx = fullBuf.indexOf(Buffer.from("ệ", "utf8")) + 1;
    expect(splitIdx).toBeGreaterThan(0);

    const spawnMock = vi.fn(() => {
      void (async () => {
        child.stdout.write(fullBuf.subarray(0, splitIdx));
        await new Promise((r) => setTimeout(r, 5));
        child.stdout.write(fullBuf.subarray(splitIdx));
        child.stdout.end();
        child.stderr.end();
        child.exitCode = 0;
        child.emit("exit", 0, null);
        child.emit("close", 0, null);
      })();
      return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const adapter = createGeminiAdapter({ spawn: spawnMock, env: { PATH: "/usr/bin" } });
    const events = await collectEvents(adapter.run(makeInput()));

    expect(events).toEqual([
      { type: "text", delta: "Xin chào Việt Nam 😀" },
      { type: "text_end" },
    ]);
  });
});
