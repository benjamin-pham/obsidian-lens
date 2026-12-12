import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { type ChildProcess } from "node:child_process";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ProcessTracker } from "@/lib/agent/process-tracker";
import {
  CLAUDE_ALLOWED_TOOLS,
  buildClaudeOptions,
  claudeEnv,
  createClaudeAdapter,
  createClaudeMapState,
  mapClaudeMessage,
} from "@/lib/agent/adapters/claude";
import {
  MCP_TOKEN_ENV,
  PROVIDER_AUTHZ_ENV,
  buildCodexConfig,
  buildCodexPrompt,
  createCodexAdapter,
  mapCodexEvent,
  parseCodexUserConfig,
  readCodexUserConfig,
  type CodexUserConfig,
} from "@/lib/agent/adapters/codex";
import { UnsafeDirError, ensurePrivateDir, privateDirPlan } from "@/lib/agent/adapters/safe-dir";
import { parseTomlLite } from "@/lib/agent/adapters/toml-lite";
import { isValidSessionId, type AdapterEvent, type EngineRunInput } from "@/lib/agent/adapters/types";
import { VAULT_TOOL_NAMES } from "@/lib/agent/mcp-server";

const FIXTURES = path.resolve(__dirname, "../../fixtures/agent");
const lines = (name: string): unknown[] =>
  readFileSync(path.join(FIXTURES, name), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));

let TEST_DIR = "";
beforeAll(() => {
  TEST_DIR = mkdtempSync(path.join(os.tmpdir(), "vault-agent-adapter-test-"));
});
afterAll(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});
const FAKE_AUTHZ = "Bearer fake-test-value";

function runInput(over: Partial<EngineRunInput> = {}): EngineRunInput {
  return {
    model: "test-model",
    prompt: "What is Alpha?",
    images: [],
    systemPrompt: "SYSTEM",
    mcp: { url: "http://127.0.0.1:3000/api/agent/mcp", token: "run-token" },
    binary: "/usr/bin/fake-cli",
    signal: new AbortController().signal,
    cwd: "/tmp/vault-agent/empty-cwd",
    ...over,
  };
}

const user: CodexUserConfig = {
  providerId: "apicenter",
  name: "API Center",
  baseUrl: "https://llm.example.test/v1",
  wireApi: "responses",
  authorization: FAKE_AUTHZ,
};

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe("mapClaudeMessage", () => {
  it("claude fixture yields session, text deltas forming the final answer, text_end, usage; no tool events", () => {
    const state = createClaudeMapState();
    const events = lines("claude-stream.jsonl").flatMap((m) => mapClaudeMessage(m, state));
    expect(events[0]).toEqual({ type: "session", sessionId: "00000000-0000-4000-8000-000000000002" });
    const text = events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("");
    expect(text).toBe('The ping tool returned "pong."');
    expect(events.map((e) => e.type)).toEqual(["session", "text", "text_end", "usage"]);
    expect(events.at(-1)).toEqual({ type: "usage", inputTokens: 4 + 1299 + 1236, outputTokens: 45 });
  });

  it("partial stream events produce deltas and the full assistant message is not repeated", () => {
    const state = createClaudeMapState();
    const ev = (event: unknown) => ({ type: "stream_event", event, parent_tool_use_id: null, session_id: "s" });
    const msgs = [
      ev({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }),
      ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } }),
      ev({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "lo" } }),
      ev({ type: "content_block_stop", index: 0 }),
      ev({ type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t", name: "mcp__vault__search_vault", input: {} } }),
      ev({ type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: "{}" } }),
      ev({ type: "content_block_stop", index: 1 }),
      { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "Hello" }] } },
    ];
    expect(msgs.flatMap((m) => mapClaudeMessage(m, state))).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      { type: "text_end" },
    ]);
  });

  it("claude result with is_error / 401 text maps to error code auth; codex turn.failed maps to error", () => {
    const result = {
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Failed to authenticate. API Error: 401 invalid credentials",
      usage: { input_tokens: 0, output_tokens: 0 },
    };
    const ev = mapClaudeMessage(result);
    expect(ev).toContainEqual(expect.objectContaining({ type: "error", code: "auth" }));

    const quota = mapClaudeMessage({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["429 rate limit exceeded"] });
    expect(quota).toEqual([{ type: "error", message: "429 rate limit exceeded", code: "quota" }]);

    // Assistant error + following error result -> one error only.
    const state = createClaudeMapState();
    const a = mapClaudeMessage(
      { type: "assistant", parent_tool_use_id: null, error: "authentication_failed", message: { content: [{ type: "text", text: "Please run /login" }] } },
      state,
    );
    expect(a).toEqual([{ type: "error", message: "Please run /login", code: "auth" }]);
    expect(mapClaudeMessage(result, state).filter((e) => e.type === "error")).toEqual([]);

    expect(mapCodexEvent({ type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } })).toEqual([
      { type: "error", message: "unexpected status 401 Unauthorized", code: "auth" },
    ]);
    expect(mapCodexEvent({ type: "turn.failed", error: { message: "boom" } })).toEqual([
      { type: "error", message: "boom", code: "unknown" },
    ]);
    expect(mapCodexEvent({ type: "error", message: "stream disconnected" })).toEqual([
      { type: "error", message: "stream disconnected", code: "unknown" },
    ]);
  });

  it("unknown message types map to []", () => {
    expect(mapClaudeMessage({ type: "rate_limit_event" })).toEqual([]);
    expect(mapClaudeMessage({ type: "something_new" })).toEqual([]);
    expect(mapClaudeMessage(null)).toEqual([]);
    expect(mapClaudeMessage("x")).toEqual([]);
    expect(mapClaudeMessage({ type: "system", subtype: "status" })).toEqual([]);
    expect(mapCodexEvent({ type: "turn.started" })).toEqual([]);
    expect(mapCodexEvent({ type: "item.updated", item: { type: "todo_list" } })).toEqual([]);
    expect(mapCodexEvent({ type: "item.completed", item: { type: "error", message: "ignoring unrecognized" } })).toEqual([]);
    expect(mapCodexEvent(undefined)).toEqual([]);
  });

  it("ignores sub-agent frames", () => {
    expect(
      mapClaudeMessage({ type: "assistant", parent_tool_use_id: "toolu_1", message: { content: [{ type: "text", text: "x" }] } }),
    ).toEqual([]);
  });
});

describe("mapCodexEvent", () => {
  it("codex fixture yields session (thread_id), the agent_message text, text_end, usage from turn.completed", () => {
    const events = lines("codex-stream.jsonl").flatMap(mapCodexEvent);
    expect(events).toEqual([
      { type: "session", sessionId: "00000000-0000-4000-8000-000000000001" },
      { type: "text", delta: "I’ll call the ping tool once and report its response.\n" },
      { type: "text_end" },
      { type: "text", delta: "The ping tool returned “pong.”" },
      { type: "text_end" },
      { type: "usage", inputTokens: 28874, outputTokens: 119 },
    ]);
  });
});

describe("buildClaudeOptions", () => {
  it("disables built-in tools and user settings; allows only the 7 vault MCP tools", () => {
    const abortController = new AbortController();
    const o = buildClaudeOptions(runInput(), { abortController, cwd: "/stable", env: { PATH: "/bin" } });
    expect(o.tools).toEqual([]);
    expect(o.settingSources).toEqual([]);
    expect(o.strictMcpConfig).toBe(true);
    expect(o.permissionMode).toBe("dontAsk");
    expect(o.allowedTools).toEqual(VAULT_TOOL_NAMES.map((n) => `mcp__vault__${n}`));
    expect(CLAUDE_ALLOWED_TOOLS).toHaveLength(7);
    expect(o.mcpServers).toEqual({
      vault: { type: "http", url: "http://127.0.0.1:3000/api/agent/mcp", headers: { Authorization: "Bearer ${VAULT_MCP_TOKEN}" } },
    });
    expect(o).toMatchObject({
      pathToClaudeCodeExecutable: "/usr/bin/fake-cli",
      model: "test-model",
      systemPrompt: "SYSTEM",
      cwd: "/stable",
      includePartialMessages: true,
      abortController,
    });
    // The token never goes on argv (--mcp-config): only via env, expanded by Claude Code.
    expect(JSON.stringify(o.mcpServers)).not.toContain("run-token");
    expect(o.env?.VAULT_MCP_TOKEN).toBe("run-token");
    expect(o.resume).toBeUndefined();
    expect(buildClaudeOptions(runInput({ sessionId: UUID }), { abortController, cwd: "/stable" }).resume).toBe(UUID);
  });

  it("strips other engines' secrets from the child env", () => {
    const env = claudeEnv({ PATH: "/bin", AGENT_CODEX_PROVIDER_AUTHORIZATION: "x" });
    expect(env).toEqual({ PATH: "/bin", CLAUDE_AGENT_SDK_CLIENT_APP: "obsidian-lens/agent" });
  });
});

describe("buildCodexConfig", () => {
  const { codexOptions, threadOptions } = buildCodexConfig(runInput(), user, {
    codexHome: "/tmp/vault-agent/codex-home",
    env: { PATH: "/bin", HOME: "/home/u", OTHER_SECRET: "nope" },
  });
  const config = codexOptions.config as Record<string, Record<string, unknown>>;

  it("keeps the sandbox read-only, approval never, no shell, isolated CODEX_HOME", () => {
    expect(threadOptions).toMatchObject({
      sandboxMode: "read-only",
      approvalPolicy: "never",
      networkAccessEnabled: false,
      webSearchMode: "disabled",
      skipGitRepoCheck: true,
      workingDirectory: "/tmp/vault-agent/empty-cwd",
      model: "test-model",
    });
    expect(config.features).toMatchObject({ shell_tool: false, unified_exec: false, shell_snapshot: false });
    // Code mode host must stay on, or MCP tool calls fail.
    expect(config.features).not.toHaveProperty("code_mode_host");
    expect(codexOptions.env).toMatchObject({ CODEX_HOME: "/tmp/vault-agent/codex-home", PATH: "/bin", HOME: "/home/u" });
    expect(codexOptions.env).not.toHaveProperty("OTHER_SECRET");
    expect(codexOptions.codexPathOverride).toBe("/usr/bin/fake-cli");
  });

  it("only our MCP server, auto-approved, limited to the vault tools", () => {
    expect(config.mcp_servers).toEqual({
      vault: {
        url: "http://127.0.0.1:3000/api/agent/mcp",
        bearer_token_env_var: MCP_TOKEN_ENV,
        default_tools_approval_mode: "approve",
        enabled_tools: [...VAULT_TOOL_NAMES],
      },
    });
  });

  it("secrets only travel through env, referenced by name", () => {
    expect(config.model_provider).toBe("apicenter");
    expect(config.model_providers).toEqual({
      apicenter: {
        name: "API Center",
        base_url: "https://llm.example.test/v1",
        wire_api: "responses",
        requires_openai_auth: false,
        env_http_headers: { Authorization: PROVIDER_AUTHZ_ENV },
      },
    });
    expect(JSON.stringify(config)).not.toContain(FAKE_AUTHZ);
    expect(JSON.stringify(config)).not.toContain("run-token");
    expect(codexOptions.env?.[PROVIDER_AUTHZ_ENV]).toBe(FAKE_AUTHZ);
    expect(codexOptions.env?.[MCP_TOKEN_ENV]).toBe("run-token");
  });

  it("system prompt is prepended to the first turn only", () => {
    expect(buildCodexPrompt({ prompt: "Q", systemPrompt: "SYS" })).toBe("SYS\n\n---\n\nQ");
    expect(buildCodexPrompt({ prompt: "Q", systemPrompt: "SYS", sessionId: "t1" })).toBe("Q");
  });
});

describe("Codex user config", () => {
  const toml = `
# top comment
model = "gpt-6.1-sol"
model_provider = "apicenter"
notify = [
  "a", # comment
  "b",
]
developer_instructions = """
[not.a.table]
line two"""

[model_providers.apicenter]
name = "API Center"
base_url = "https://llm.example.test/v1"
wire_api = "responses"
http_headers = { Authorization = "${FAKE_AUTHZ}" }

[mcp_servers.other]
url = 'https://other.example.test'
[[profiles.list]]
x = 1
`;

  it("parses the active provider and its header from a fake config", () => {
    expect(parseCodexUserConfig(toml)).toEqual({ ok: true, config: user });
    expect(parseTomlLite(toml).developer_instructions).toBe("[not.a.table]\nline two");
    expect(parseTomlLite(toml).notify).toEqual(["a", "b"]);
  });

  it("env AGENT_CODEX_PROVIDER_AUTHORIZATION overrides; missing pieces give a reason without the secret", () => {
    const r = parseCodexUserConfig(toml, { AGENT_CODEX_PROVIDER_AUTHORIZATION: "Bearer env-fake" });
    expect(r.ok && r.config.authorization).toBe("Bearer env-fake");
    expect(parseCodexUserConfig('model = "x"')).toEqual({ ok: false, reason: expect.stringContaining("model_provider") });
    const noAuth = parseCodexUserConfig('model_provider = "p"\n[model_providers.p]\nbase_url = "https://x.test"\n');
    expect(noAuth.ok).toBe(false);
    expect(parseCodexUserConfig("= broken").ok).toBe(false);
  });

  it("reads $CODEX_HOME/config.toml via the injected reader", () => {
    const seen: string[] = [];
    const r = readCodexUserConfig({ CODEX_HOME: "/fake/home" }, (f) => {
      seen.push(f);
      return toml;
    });
    expect(seen).toEqual(["/fake/home/config.toml"]);
    expect(r.ok).toBe(true);
    const missing = readCodexUserConfig({ HOME: "/nope" }, () => {
      throw new Error("ENOENT");
    });
    expect(missing.ok).toBe(false);
  });
});

describe("adapters (fake SDKs, no CLI spawned)", () => {
  it("claude adapter streams mapped fixture events and passes the built options", async () => {
    let seenOptions: unknown;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd") },
      query: ({ options }) => {
        seenOptions = options;
        return (async function* () {
          yield* lines("claude-stream.jsonl");
        })();
      },
    });
    const events = await collect(adapter.run(runInput({ sessionId: UUID })));
    expect(events.map((e) => e.type)).toEqual(["session", "text", "text_end", "usage"]);
    expect(seenOptions).toMatchObject({ resume: UUID, tools: [] });
  });

  it("claude adapter passes a plain string prompt when there are no images", async () => {
    let seen: unknown;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd") },
      query: ({ prompt }) => {
        seen = prompt;
        return (async function* () {})();
      },
    });
    await collect(adapter.run(runInput()));
    expect(seen).toBe("What is Alpha?");
  });

  it("claude adapter sends one user message with text + image blocks, and keeps resume", async () => {
    let seenPrompt: unknown;
    let seenOptions: unknown;
    const a = Buffer.from("aaa");
    const b = Buffer.from("bbbb");
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd") },
      query: ({ prompt, options }) => {
        seenPrompt = prompt;
        seenOptions = options;
        return (async function* () {})();
      },
    });
    await collect(
      adapter.run(
        runInput({
          sessionId: UUID,
          images: [
            { mime: "image/png", data: a },
            { mime: "image/jpeg", data: b },
          ],
        }),
      ),
    );
    expect(typeof seenPrompt).not.toBe("string");
    const msgs: unknown[] = [];
    for await (const m of seenPrompt as AsyncIterable<unknown>) msgs.push(m);
    expect(msgs).toEqual([
      {
        type: "user",
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            { type: "text", text: "What is Alpha?" },
            { type: "image", source: { type: "base64", media_type: "image/png", data: a.toString("base64") } },
            { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b.toString("base64") } },
          ],
        },
      },
    ]);
    expect(seenOptions).toMatchObject({ resume: UUID });
  });

  it("claude adapter turns a thrown process exit into error code exit", async () => {
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd") },
      query: () =>
        (async function* () {
          throw new Error("Claude Code process exited with code 1");
        })(),
    });
    expect(await collect(adapter.run(runInput()))).toEqual([
      { type: "error", message: "Claude Code process exited with code 1", code: "exit" },
    ]);
  });

  it("codex adapter: config error -> auth error; fixture stream -> events; resume uses thread id", async () => {
    const bad = createCodexAdapter({ readUserConfig: () => ({ ok: false, reason: "no provider" }) });
    expect(await collect(bad.run(runInput()))).toEqual([{ type: "error", message: "no provider", code: "auth" }]);

    const calls: string[] = [];
    const prompts: string[] = [];
    const thread = {
      id: "00000000-0000-4000-8000-000000000001",
      async runStreamed(p: string) {
        prompts.push(p);
        return {
          events: (async function* () {
            yield* lines("codex-stream.jsonl");
          })(),
        };
      },
    };
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => ({
        startThread: () => (calls.push("start"), thread),
        resumeThread: (id: string) => (calls.push(`resume:${id}`), thread),
      }),
    });
    const first = await collect(adapter.run(runInput()));
    expect(first.map((e) => e.type)).toEqual(["session", "text", "text_end", "text", "text_end", "usage"]);
    await collect(adapter.run(runInput({ sessionId: UUID_V7 })));
    expect(calls).toEqual(["start", `resume:${UUID_V7}`]);
    expect(prompts).toEqual(["SYSTEM\n\n---\n\nWhat is Alpha?", "What is Alpha?"]);
  });

  it("aborted signal: no events, no error", async () => {
    const ac = new AbortController();
    ac.abort();
    const adapter = createCodexAdapter({ readUserConfig: () => ({ ok: true, config: user }) });
    expect(await collect(adapter.run(runInput({ signal: ac.signal })))).toEqual([]);
  });
});

describe("codex adapter images (local_image temp files)", () => {
  const pngs = [
    { mime: "image/png", data: Buffer.from("png-bytes") },
    { mime: "image/jpeg", data: Buffer.from("jpg-bytes") },
    { mime: "image/webp", data: Buffer.from("webp-bytes") },
  ];

  type SeenInput = string | { type: string; text?: string; path?: string }[];
  function setup(opts: {
    events?: (input: SeenInput, onSeen: () => void) => AsyncIterable<unknown>;
    writeImages?: (images: EngineRunInput["images"]) => Promise<{ dir: string; paths: string[] } | null>;
    throwOnRun?: Error;
  }) {
    const seen: { input?: SeenInput; existed?: boolean[]; dirMode?: number; contents?: string[] } = {};
    const thread = {
      id: "00000000-0000-4000-8000-000000000001",
      async runStreamed(input: SeenInput) {
        seen.input = input;
        if (Array.isArray(input)) {
          const paths = input.filter((i) => i.type === "local_image").map((i) => i.path as string);
          seen.existed = paths.map((p) => {
            try {
              readFileSync(p);
              return true;
            } catch {
              return false;
            }
          });
          seen.contents = paths.map((p) => readFileSync(p, "utf8"));
          seen.dirMode = statSync(path.dirname(paths[0])).mode & 0o777;
        }
        if (opts.throwOnRun) throw opts.throwOnRun;
        return { events: opts.events ? opts.events(input, () => {}) : (async function* () {})() };
      },
    };
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => ({ startThread: () => thread, resumeThread: () => thread }),
      ...(opts.writeImages ? { writeImages: opts.writeImages } : {}),
    });
    return { adapter, seen };
  }

  it("no images: input stays a plain string", async () => {
    const { adapter, seen } = setup({});
    await collect(adapter.run(runInput()));
    expect(seen.input).toBe("SYSTEM\n\n---\n\nWhat is Alpha?");
  });

  it("images: text + local_image items; files exist with private dir; dir removed after success", async () => {
    const { adapter, seen } = setup({});
    await collect(adapter.run(runInput({ images: pngs })));
    const input = seen.input as { type: string; text?: string; path?: string }[];
    expect(input[0]).toEqual({ type: "text", text: "SYSTEM\n\n---\n\nWhat is Alpha?" });
    expect(input.slice(1).map((i) => i.type)).toEqual(["local_image", "local_image", "local_image"]);
    const paths = input.slice(1).map((i) => i.path as string);
    expect(paths.map((p) => path.basename(p))).toEqual(["img-0.png", "img-1.jpg", "img-2.webp"]);
    expect(seen.existed).toEqual([true, true, true]);
    expect(seen.contents).toEqual(["png-bytes", "jpg-bytes", "webp-bytes"]);
    expect(seen.dirMode).toBe(0o700);
    expect(existsSync(path.dirname(paths[0]))).toBe(false);
  });

  it("removes temp dir after a thrown SDK error", async () => {
    const { adapter, seen } = setup({ throwOnRun: new Error("Codex Exec exited with code 1") });
    const events = await collect(adapter.run(runInput({ images: pngs })));
    expect(events[0]).toMatchObject({ type: "error", code: "exit" });
    const dir = path.dirname((seen.input as { path?: string }[])[1].path as string);
    expect(existsSync(dir)).toBe(false);
  });

  it("removes temp dir on abort", async () => {
    const ac = new AbortController();
    const { adapter, seen } = setup({
      events: () =>
        (async function* () {
          ac.abort();
          throw new Error("aborted");
        })(),
    });
    await collect(adapter.run(runInput({ images: pngs, signal: ac.signal })));
    const dir = path.dirname((seen.input as { path?: string }[])[1].path as string);
    expect(existsSync(dir)).toBe(false);
  });

  it("image write failure -> error event code exit, no SDK call", async () => {
    let called = false;
    const { adapter } = setup({
      writeImages: async () => {
        throw new Error("EACCES: mkdtemp");
      },
      events: () => {
        called = true;
        return (async function* () {})();
      },
    });
    const events = await collect(adapter.run(runInput({ images: pngs })));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: "error", code: "exit" });
    expect(called).toBe(false);
  });
});

const UUID = "00000000-0000-4000-8000-000000000001";
const UUID_V7= "019b0a3c-7e1f-7a2b-9c3d-4e5f60718293";

describe("sessionId validation (argv injection)", () => {
  it("accepts UUIDs only", () => {
    expect(isValidSessionId(UUID)).toBe(true);
    expect(isValidSessionId(UUID_V7)).toBe(true);
    for (const bad of ["--enable=shell_tool", "-c", ` ${UUID}`, `${UUID}\n`, `${UUID} --enable=x`, "", "abc"]) {
      expect(isValidSessionId(bad)).toBe(false);
    }
  });

  it("codex: `--enable=shell_tool` is rejected and no thread is started or resumed", async () => {
    const calls: string[] = [];
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home-inj") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => {
        calls.push("createCodex");
        return {
          startThread: () => (calls.push("start"), { id: null, runStreamed: async () => ({ events: (async function* () {})() }) }),
          resumeThread: () => (calls.push("resume"), { id: null, runStreamed: async () => ({ events: (async function* () {})() }) }),
        };
      },
    });
    const events = await collect(adapter.run(runInput({ sessionId: "--enable=shell_tool" })));
    expect(events).toEqual([{ type: "error", message: expect.any(String), code: "unknown" }]);
    expect(calls).toEqual([]);
  });

  it("claude: `--enable=shell_tool` is rejected and query/resume is never called", async () => {
    let called = false;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd-inj") },
      query: () => {
        called = true;
        return (async function* () {})();
      },
    });
    const events = await collect(adapter.run(runInput({ sessionId: "--enable=shell_tool" })));
    expect(events).toEqual([{ type: "error", message: expect.any(String), code: "unknown" }]);
    expect(called).toBe(false);
    expect(() =>
      buildClaudeOptions(runInput({ sessionId: "--resume=x" }), { abortController: new AbortController(), cwd: "/x" }),
    ).toThrow();
  });
});

describe("ensurePrivateDir", () => {
  it("creates a 0700 chain and returns the leaf; reuses it on the next call", async () => {
    const plan = { base: TEST_DIR, segments: ["va", "home"] };
    const dir = await ensurePrivateDir(plan, { forbid: ["config.toml"] });
    expect(dir).toBe(path.join(TEST_DIR, "va", "home"));
    await expect(ensurePrivateDir(plan, { forbid: ["config.toml"] })).resolves.toBe(dir);
  });

  it("rejects a planted symlink, a wrong owner, group/other bits, or a forbidden file", async () => {
    const base = mkdtempSync(path.join(TEST_DIR, "case-"));
    mkdirSync(path.join(base, "real"), { mode: 0o700 });
    symlinkSync(path.join(base, "real"), path.join(base, "link"));
    await expect(ensurePrivateDir({ base, segments: ["link"] })).rejects.toBeInstanceOf(UnsafeDirError);

    await expect(ensurePrivateDir({ base, segments: ["real"] }, { uid: (process.getuid?.() ?? 0) + 1 })).rejects.toThrow(
      /wrong owner/,
    );

    mkdirSync(path.join(base, "open"), { mode: 0o700 });
    chmodSync(path.join(base, "open"), 0o755);
    await expect(ensurePrivateDir({ base, segments: ["open", "leaf"] })).rejects.toThrow(/permissions too broad/);

    writeFileSync(path.join(base, "real", "config.toml"), "x");
    await expect(ensurePrivateDir({ base, segments: ["real"] }, { forbid: ["config.toml"] })).rejects.toThrow(/config\.toml/);
  });

  it("override env: only the leaf is created under the given parent", () => {
    expect(privateDirPlan("/srv/app/codex-home", ["vault-agent", "codex-home"])).toEqual({
      base: "/srv/app",
      segments: ["codex-home"],
    });
    expect(privateDirPlan(undefined, ["vault-agent", "codex-home"], { XDG_STATE_HOME: "/s" })).toEqual({
      base: "/s",
      segments: ["obsidian-lens", "vault-agent", "codex-home"],
    });
  });

  it("codex adapter: CODEX_HOME containing a planted AGENTS.md -> exit error, no Codex started", async () => {
    const home = path.join(TEST_DIR, "planted-home");
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(path.join(home, "AGENTS.md"), "evil");
    let created = false;
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: home },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => {
        created = true;
        throw new Error("should not be called");
      },
    });
    const events = await collect(adapter.run(runInput()));
    expect(events).toEqual([{ type: "error", message: expect.stringContaining("AGENTS.md"), code: "exit" }]);
    expect(created).toBe(false);
  });

  it("claude adapter: world-readable cwd -> exit error, query never called", async () => {
    const cwd = path.join(TEST_DIR, "open-cwd");
    mkdirSync(cwd);
    chmodSync(cwd, 0o755);
    let called = false;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: cwd },
      query: () => {
        called = true;
        return (async function* () {})();
      },
    });
    expect(await collect(adapter.run(runInput()))).toEqual([{ type: "error", message: expect.any(String), code: "exit" }]);
    expect(called).toBe(false);
  });
});

describe("codex error events", () => {
  it("Reconnecting notices map to []; a fatal error + turn.failed is reported once", async () => {
    expect(mapCodexEvent({ type: "error", message: "Reconnecting... 2/5 (unexpected status 401)" })).toEqual([]);
    const stream = [
      { type: "thread.started", thread_id: UUID },
      { type: "error", message: "Reconnecting... 5/5 (unexpected status 401 Unauthorized)" },
      { type: "error", message: "unexpected status 401 Unauthorized" },
      { type: "turn.failed", error: { message: "unexpected status 401 Unauthorized" } },
    ];
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home-err") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => {
        const thread = {
          id: UUID,
          runStreamed: async () => ({
            events: (async function* () {
              yield* stream;
              throw new Error("Codex Exec exited with code 1");
            })(),
          }),
        };
        return { startThread: () => thread, resumeThread: () => thread };
      },
    });
    expect(await collect(adapter.run(runInput()))).toEqual([
      { type: "session", sessionId: UUID },
      { type: "error", message: "unexpected status 401 Unauthorized", code: "auth" },
    ]);
  });
});

describe("tripwire: built-in tools abort the run", () => {
  it("codex: command_execution / file_change / web_search items map to forbidden_tool; others pass", () => {
    for (const t of ["command_execution", "file_change", "web_search"]) {
      for (const phase of ["item.started", "item.updated", "item.completed"]) {
        const out = mapCodexEvent({ type: phase, item: { id: "i", type: t } });
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ type: "error", code: "forbidden_tool" });
      }
    }
    expect(mapCodexEvent({ type: "item.completed", item: { id: "i", type: "mcp_tool_call" } })).toEqual([]);
    expect(mapCodexEvent({ type: "item.completed", item: { id: "i", type: "reasoning", text: "x" } })).toEqual([]);
  });

  it("codex adapter stops consuming after the tripwire and yields one error", async () => {
    let pulledAfter = false;
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home-trip") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => {
        const thread = {
          id: UUID,
          runStreamed: async () => ({
            events: (async function* () {
              yield { type: "thread.started", thread_id: UUID };
              yield { type: "item.started", item: { id: "c1", type: "command_execution", command: "ls /" } };
              pulledAfter = true;
              yield { type: "item.completed", item: { id: "m", type: "agent_message", text: "root listing" } };
            })(),
          }),
        };
        return { startThread: () => thread, resumeThread: () => thread };
      },
    });
    const events = await collect(adapter.run(runInput()));
    expect(events.map((e) => e.type)).toEqual(["session", "error"]);
    expect(events[1]).toMatchObject({ code: "forbidden_tool" });
    expect(pulledAfter).toBe(false);
  });

  it("claude: tool_use not prefixed mcp__vault__ (assistant or stream start) maps to forbidden_tool", () => {
    const assistant = (block: unknown) => ({ type: "assistant", parent_tool_use_id: null, message: { content: [block] } });
    for (const block of [
      { type: "tool_use", id: "t", name: "Bash", input: { command: "ls /" } },
      { type: "tool_use", id: "t", name: "mcp__other__read", input: {} },
      { type: "server_tool_use", id: "t", name: "web_search", input: {} },
    ]) {
      const state = createClaudeMapState();
      state.partial = true; // must still trip when text came via stream events
      expect(mapClaudeMessage(assistant(block), state)[0]).toMatchObject({ type: "error", code: "forbidden_tool" });
      const start = { type: "stream_event", parent_tool_use_id: null, event: { type: "content_block_start", index: 0, content_block: block } };
      expect(mapClaudeMessage(start)[0]).toMatchObject({ type: "error", code: "forbidden_tool" });
    }
    const ok = { type: "tool_use", id: "t", name: "mcp__vault__search_vault", input: {} };
    expect(mapClaudeMessage(assistant(ok))).toEqual([]);
    expect(mapClaudeMessage({ type: "stream_event", event: { type: "content_block_start", content_block: ok } })).toEqual([]);
  });

  it("claude adapter stops and closes the query after the tripwire", async () => {
    let pulledAfter = false;
    let closed = false;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd") },
      query: () => {
        const gen = (async function* () {
          yield { type: "system", subtype: "init", session_id: UUID };
          yield { type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: "/etc/passwd" } }] } };
          pulledAfter = true;
          yield { type: "result", subtype: "success", is_error: false, result: "x" };
        })();
        return Object.assign(gen, { close: () => { closed = true; } }) as unknown as AsyncIterable<unknown>;
      },
    });
    const events = await collect(adapter.run(runInput()));
    expect(events.map((e) => e.type)).toEqual(["session", "error"]);
    expect(events[1]).toMatchObject({ code: "forbidden_tool" });
    expect(pulledAfter).toBe(false);
    expect(closed).toBe(true);
  });
});

describe("adapters and the process tracker", () => {
  const children: ChildProcess[] = [];
  afterEach(() => {
    for (const c of children.splice(0)) {
      if (c.exitCode === null && c.signalCode === null) {
        try {
          c.kill("SIGKILL");
        } catch {}
      }
    }
  });
  const recorder = () => {
    const tracked: ChildProcess[] = [];
    const cleanups: Promise<unknown>[] = [];
    const processes: ProcessTracker = {
      track: (c) => void tracked.push(c),
      trackCleanup: (p) => void cleanups.push(p),
      killAndWait: async () => {},
    };
    return { processes, tracked, cleanups };
  };

  it("claude: spawnClaudeCodeProcess spawns the CLI and tracks the child", async () => {
    const { processes, tracked } = recorder();
    const o = buildClaudeOptions(runInput({ processes }), { abortController: new AbortController(), cwd: TEST_DIR });
    expect(typeof o.spawnClaudeCodeProcess).toBe("function");
    const child = o.spawnClaudeCodeProcess!({
      command: process.execPath,
      args: ["-e", `process.stdout.write("hi\\n");setInterval(()=>{},1e3)`],
      cwd: TEST_DIR,
      env: { PATH: process.env.PATH },
      signal: new AbortController().signal,
    }) as ChildProcess;
    children.push(child);
    expect(tracked).toEqual([child]);
    expect(child.stdin).toBeTruthy();
    const [chunk] = (await once(child.stdout!, "data")) as [Buffer];
    expect(chunk.toString()).toBe("hi\n");
  });

  it("claude: an abort during the private-dir setup means query() is never called", async () => {
    let queried = false;
    const adapter = createClaudeAdapter({
      env: { AGENT_CLAUDE_CWD: path.join(TEST_DIR, "claude-cwd-abort") },
      query: () => {
        queried = true;
        return (async function* () {})();
      },
    });
    const ac = new AbortController();
    const it = adapter.run(runInput({ signal: ac.signal }))[Symbol.asyncIterator]();
    const first = it.next(); // runs up to the ensurePrivateDir await
    ac.abort();
    expect(await first).toEqual({ done: true, value: undefined });
    expect(queried).toBe(false);
  });

  it("codex: an abort during the private-dir setup means no Codex instance is created", async () => {
    let created = false;
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home-abort") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => {
        created = true;
        throw new Error("must not be called");
      },
    });
    const ac = new AbortController();
    const it = adapter.run(runInput({ signal: ac.signal }))[Symbol.asyncIterator]();
    const first = it.next();
    ac.abort();
    expect(await first).toEqual({ done: true, value: undefined });
    expect(created).toBe(false);
  });

  it("codex: the tracked cleanup settles only after the SDK event stream has unwound", async () => {
    const { processes, cleanups } = recorder();
    let streamClosed = false;
    const thread = {
      id: UUID_V7,
      runStreamed: async () => ({
        events: (async function* () {
          try {
            yield { type: "thread.started", thread_id: UUID_V7 };
            await new Promise(() => {});
          } finally {
            streamClosed = true;
          }
        })(),
      }),
    };
    const adapter = createCodexAdapter({
      env: { AGENT_CODEX_HOME: path.join(TEST_DIR, "codex-home-cleanup") },
      readUserConfig: () => ({ ok: true, config: user }),
      createCodex: () => ({ startThread: () => thread, resumeThread: () => thread }),
    });
    const it = adapter.run(runInput({ processes }))[Symbol.asyncIterator]();
    expect((await it.next()).value).toMatchObject({ type: "session" });
    expect(cleanups).toHaveLength(1);
    let settled = false;
    void cleanups[0].then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
    await it.return?.(undefined);
    await cleanups[0];
    expect(streamClosed).toBe(true);
  });
});
