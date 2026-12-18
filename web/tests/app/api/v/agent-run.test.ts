import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/mcp-ownership", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/mcp-ownership")>()),
  ensureMcpOwnership: async () => ({ ok: true }),
}));
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { VaultNotFoundError } from "@/lib/obsidian/vault-registry";
import { CUSTOM_AGENT_TRAIL, EventType, type AgUiEvent } from "@/lib/agent/ag-ui";
import type { AdapterEvent, EngineAdapter, EngineRunInput } from "@/lib/agent/adapters/types";
import type { EngineInfo } from "@/lib/agent/engines";
import { RunRegistry } from "@/lib/agent/run-bus";
import { MAX_BODY_BYTES, createRunPostHandler, sseStream } from "@/app/api/v/[vault]/agent/run/route";
import { createMcpPostHandler } from "@/app/api/agent/mcp/route";

let tmp: string;
let index: VaultIndex;
const prevFlag = process.env.AGENT_ENABLED;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-run-route-"));
  fs.writeFileSync(path.join(tmp, "A.md"), "# A\nintro alpha\n## Details\nmore alpha\n");
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (prevFlag === undefined) delete process.env.AGENT_ENABLED;
  else process.env.AGENT_ENABLED = prevFlag;
});
beforeEach(() => {
  process.env.AGENT_ENABLED = "1";
});

const ENGINES: EngineInfo[] = [
  { id: "claude", label: "Claude", available: true, binary: "/bin/claude", models: [{ id: "claude-opus-5-5", label: "opus" }] },
  { id: "codex", label: "Codex", available: false, reason: "chưa cài codex", binary: "codex", models: [{ id: "gpt-6.1-sol", label: "gpt-6.1-sol" }] },
];

const load = async (vault: string) => {
  if (vault !== "t") throw new VaultNotFoundError();
  return index;
};

const ctx = (vault: string) => ({ params: Promise.resolve({ vault }) });
const body = (over: Record<string, unknown> = {}) => ({
  engine: "claude",
  model: "claude-opus-5-5",
  message: "What is A?",
  runId: "run-1",
  threadId: "thread-1",
  ...over,
});

function post(b: unknown, signal?: AbortSignal): Request {
  return new Request("http://127.0.0.1:3000/api/v/t/agent/run", {
    method: "POST",
    headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
    body: typeof b === "string" ? b : JSON.stringify(b),
    signal,
  });
}

function parseSse(text: string): AgUiEvent[] {
  return text
    .split("\n\n")
    .filter((c) => c.startsWith("data: "))
    .map((c) => JSON.parse(c.slice(6)) as AgUiEvent);
}

const waitAbort = (signal: AbortSignal) =>
  new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener("abort", () => r(), { once: true })));

/** Calls a vault tool through the real MCP route with the run's bearer token. */
async function mcpCall(registry: RunRegistry, token: string, name: string, args: Record<string, unknown>) {
  const mcp = createMcpPostHandler({ registry, load });
  const res = await mcp(
    new Request("http://127.0.0.1:3000/api/agent/mcp", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3000",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    })
  );
  const json = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  return JSON.parse(json.result.content[0].text) as Record<string, unknown>;
}

describe("POST /api/v/[vault]/agent/run", () => {
  let registry: RunRegistry;
  const live: AbortController[] = [];

  beforeEach(() => {
    registry = new RunRegistry({ maxConcurrent: 2 });
  });
  afterEach(() => {
    for (const c of live.splice(0)) c.abort();
  });

  function handler(run: (input: EngineRunInput) => AsyncIterable<AdapterEvent>, extra: { timeoutMs?: number } = {}) {
    const adapter: EngineAdapter = { run };
    return createRunPostHandler({ registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, load, ...extra });
  }

  it("rejects a body above 17 MB", async () => {
    const POST = handler(async function* () {});
    const response = await POST(post(" ".repeat(17 * 1024 * 1024 + 1)), ctx("t"));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "body_too_large" });
  });

  it("accepts a JSON body larger than the old cap", async () => {
    const POST = handler(async function* () {});
    const response = await POST(post(body({ attachments: [{ name: "a.txt", mime: "text/plain", data: Buffer.alloc(40000, 97).toString("base64") }] })), ctx("t"));
    expect(response.status).toBe(200);
    await response.text();
  });

  it("returns attachment error detail", async () => {
    const POST = handler(async function* () {});
    const response = await POST(post(body({ attachments: {} })), ctx("t"));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_attachment", detail: "Attachments must be an array." });
  });

  it("resolves mentions using the loaded vault index", async () => {
    let prompt = "";
    const POST = handler(async function* (input) { prompt = input.prompt; });
    const response = await POST(post(body({ message: "@file:Plan" })), ctx("t"));
    await response.text();
    expect(prompt).toMatch(/^The user referenced these vault items/);
    expect(prompt).toContain("@file:Plan → not found in the vault");
  });

  it("streams AG-UI events as SSE, including tool events from the MCP route", async () => {
    const sid = randomUUID();
    const POST = handler(async function* (input) {
      yield { type: "session", sessionId: sid };
      const r = await mcpCall(registry, input.mcp.token, "read_section", { path: "A", section: "details" });
      expect(r.slug).toBe("A");
      yield { type: "text", delta: "A is alpha." };
      yield { type: "text_end" };
    });
    const res = await POST(post(body()), ctx("t"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const evs = parseSse(await res.text());
    expect(evs[0]).toMatchObject({ type: EventType.RUN_STARTED, runId: "run-1", threadId: "thread-1" });
    expect(evs.some((e) => e.type === EventType.TOOL_CALL_START)).toBe(true);
    expect(evs.some((e) => e.type === EventType.CUSTOM && e.name === CUSTOM_AGENT_TRAIL)).toBe(true);
    expect(evs.some((e) => e.type === EventType.TEXT_MESSAGE_CONTENT && e.delta === "A is alpha.")).toBe(true);
    const last = evs.at(-1)!;
    expect(last).toMatchObject({ type: EventType.RUN_FINISHED, result: { sessionId: sid, aborted: false, stats: { toolCalls: 1 } } });
    expect((last as { result: { stats: { charsRead: number } } }).result.stats.charsRead).toBeGreaterThan(0);
  });

  it("client disconnect mid-run aborts the adapter and frees the slot (Review Focus 4)", async () => {
    const signals: AbortSignal[] = [];
    const POST = handler(async function* (input) {
      signals.push(input.signal);
      yield { type: "text", delta: "working" };
      await waitAbort(input.signal);
    });
    // Two runs fill both slots; both clients go away.
    const clients = [new AbortController(), new AbortController()];
    const responses = await Promise.all(clients.map((c) => POST(post(body(), c.signal), ctx("t"))));
    for (const r of responses) expect(r.status).toBe(200);
    // Start the streams so the adapters run.
    const readers = responses.map((r) => r.body!.getReader());
    for (const rd of readers) await rd.read();
    for (const rd of readers) await rd.read();
    expect((await POST(post(body()), ctx("t"))).status).toBe(429);

    clients[0].abort(); // request signal
    await readers[1].cancel(); // stream cancelled by the runtime
    expect(signals.length).toBe(2);
    expect(signals.every((s) => s.aborted)).toBe(true);

    // Both slots are free again.
    const ok = new AbortController();
    live.push(ok);
    const again = await POST(post(body(), ok.signal), ctx("t"));
    expect(again.status).toBe(200);
    const again2 = new AbortController();
    live.push(again2);
    expect((await POST(post(body(), again2.signal), ctx("t"))).status).toBe(200);
    await again.body?.cancel();
  });

  it("third concurrent POST -> 429; disabled -> 404; unknown vault -> 404; empty message -> 400; unavailable engine -> 400", async () => {
    const POST = handler(async function* (input) {
      await waitAbort(input.signal);
    });
    const a = new AbortController();
    const b = new AbortController();
    live.push(a, b);
    expect((await POST(post(body(), a.signal), ctx("t"))).status).toBe(200);
    expect((await POST(post(body(), b.signal), ctx("t"))).status).toBe(200);
    const busy = await POST(post(body()), ctx("t"));
    expect(busy.status).toBe(429);
    expect(await busy.json()).toEqual({ error: "busy" });
    a.abort();
    b.abort();

    const unknownVault = await POST(post(body()), ctx("nope"));
    expect(unknownVault.status).toBe(404);
    expect(await unknownVault.json()).toEqual({ error: "Vault not found" });

    const empty = await POST(post(body({ message: "  " })), ctx("t"));
    expect(empty.status).toBe(400);
    expect((await POST(post(body({ message: "x".repeat(4001) })), ctx("t"))).status).toBe(400);
    expect((await POST(post(body({ engine: "gemini" })), ctx("t"))).status).toBe(400);
    expect((await POST(post(body({ model: "gpt-4" })), ctx("t"))).status).toBe(400);
    expect((await POST(post(body({ sessionId: "--enable=shell_tool" })), ctx("t"))).status).toBe(400);
    expect((await POST(post(body({ runId: "r".repeat(500) })), ctx("t"))).status).toBe(400);
    expect((await POST(post("{not json"), ctx("t"))).status).toBe(400);

    const unavailable = await POST(post(body({ engine: "codex", model: "gpt-6.1-sol" })), ctx("t"));
    expect(unavailable.status).toBe(400);
    expect(await unavailable.json()).toEqual({ error: "chưa cài codex" });

    delete process.env.AGENT_ENABLED;
    const disabled = await POST(post(body()), ctx("t"));
    expect(disabled.status).toBe(404);
  });

  it("timeout ends the stream with RUN_FINISHED aborted:true and frees the slot", async () => {
    const POST = handler(
      async function* (input) {
        await waitAbort(input.signal);
      },
      { timeoutMs: 30 }
    );
    const evs = parseSse(await (await POST(post(body()), ctx("t"))).text());
    expect(evs.at(-1)).toMatchObject({ type: EventType.RUN_FINISHED, result: { aborted: true } });
    expect(() => registry.finish(registry.create("t").id)).not.toThrow();
  });

  it("cross-site protection: non-JSON content type -> 415, foreign Origin -> 403, oversized body -> 413", async () => {
    let started = 0;
    const POST = handler(async function* () {
      started++;
    });
    const req = (headers: Record<string, string>, b: string = JSON.stringify(body())) =>
      new Request("http://127.0.0.1:3000/api/v/t/agent/run", { method: "POST", headers: { host: "127.0.0.1:3000", ...headers }, body: b });

    expect((await POST(req({ "content-type": "text/plain" }), ctx("t"))).status).toBe(415);
    expect((await POST(req({}), ctx("t"))).status).toBe(415);
    expect((await POST(req({ "content-type": "application/x-www-form-urlencoded" }), ctx("t"))).status).toBe(415);

    const evil = await POST(req({ "content-type": "application/json", origin: "https://evil.example", host: "127.0.0.1:3000" }), ctx("t"));
    expect(evil.status).toBe(403);
    expect((await POST(req({ "content-type": "application/json", origin: "null" }), ctx("t"))).status).toBe(403);

    // Same origin (Host or x-forwarded-host) and no Origin at all pass.
    const same = await POST(req({ "content-type": "application/json; charset=utf-8", origin: "http://127.0.0.1:3000" }), ctx("t"));
    expect(same.status).toBe(200);
    await same.text();
    const fwd = { "content-type": "application/json", origin: "https://app.example", "x-forwarded-host": "app.example" };
    process.env.AGENT_ALLOWED_HOSTS = "app.example";
    try {
      // Without AGENT_TRUST_PROXY the forwarded host is ignored (Host 127.0.0.1 is not allowlisted here).
      expect((await POST(req(fwd), ctx("t"))).status).toBe(403);
      process.env.AGENT_TRUST_PROXY = "1";
      const proxied = await POST(req(fwd), ctx("t"));
      expect(proxied.status).toBe(200);
      await proxied.text();
    } finally {
      delete process.env.AGENT_ALLOWED_HOSTS;
      delete process.env.AGENT_TRUST_PROXY;
    }

    const declared = await POST(req({ "content-type": "application/json", "content-length": String(MAX_BODY_BYTES + 1) }), ctx("t"));
    expect(declared.status).toBe(413);
    // Streamed body with no Content-Length: rejected once the cap is crossed.
    let pulled = 0;
    const huge = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        if (pulled > 3000) c.close();
        else c.enqueue(new Uint8Array(8192).fill(32));
      },
    });
    const streamed = await POST(
      new Request("http://127.0.0.1:3000/api/v/t/agent/run", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
        body: huge,
        duplex: "half",
      } as RequestInit),
      ctx("t"),
    );
    expect(streamed.status).toBe(413);
    expect(pulled).toBeLessThan(2200);
    expect(started).toBe(2);

    delete process.env.AGENT_ENABLED;
    expect((await POST(req({ "content-type": "text/plain" }), ctx("t"))).status).toBe(404);
  });
});

describe("sseStream", () => {
  it("closes as soon as the run slot is released, without waiting for a pending next()", async () => {
    let returned = false;
    const events: AsyncIterable<AgUiEvent> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<AgUiEvent>>(() => {}), // never settles
        return: async () => ((returned = true), { done: true as const, value: undefined }),
      }),
    };
    let markReleased!: () => void;
    const released = new Promise<void>((r) => (markReleased = r));
    const reader = sseStream(events, () => {}, released).getReader();
    const pending = reader.read();
    markReleased();
    expect(await pending).toEqual({ done: true, value: undefined });
    expect(returned).toBe(false);
  });

  it("a release after the stream already ended is harmless", async () => {
    const events: AsyncIterable<AgUiEvent> = (async function* () {
      yield { type: EventType.RUN_STARTED, threadId: "t", runId: "r" } as AgUiEvent;
    })();
    let markReleased!: () => void;
    const released = new Promise<void>((r) => (markReleased = r));
    const text = await new Response(sseStream(events, () => {}, released)).text();
    markReleased();
    await released;
    expect(parseSse(text).map((e) => e.type)).toEqual([EventType.RUN_STARTED]);
  });
});
