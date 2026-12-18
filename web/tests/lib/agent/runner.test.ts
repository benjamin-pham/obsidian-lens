import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/mcp-ownership", () => ({ ensureMcpOwnership: async () => ({ ok: true }) }));
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { CUSTOM_AGENT_TRAIL, EventType, type AgUiEvent } from "@/lib/agent/ag-ui";
import type { AdapterEvent, EngineAdapter, EngineRunInput } from "@/lib/agent/adapters/types";
import type { EngineInfo } from "@/lib/agent/engines";
import { BusyError, RunRegistry } from "@/lib/agent/run-bus";
import { CONVERSATION_CAP, getConversationReadSet, parseRunRequest, runAgent, type RunRequest } from "@/lib/agent/runner";
import { ToolError, readSection } from "@/lib/agent/vault-tools";

let tmp: string;
let index: VaultIndex;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "runner-vault-"));
  fs.writeFileSync(path.join(tmp, "A.md"), "# A\nintro alpha\n## Details\nmore alpha\n");
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ENGINES: EngineInfo[] = [
  { id: "claude", label: "Claude", available: true, binary: "/bin/claude", models: [{ id: "claude-opus-5-5", label: "opus" }] },
  { id: "codex", label: "Codex", available: false, reason: "chưa cài codex", binary: "codex", models: [{ id: "gpt-6.1-sol", label: "gpt-6.1-sol" }] },
];

const fake = (fn: (input: EngineRunInput, registry: RunRegistry) => AsyncIterable<AdapterEvent>, registry: RunRegistry) => {
  const inputs: EngineRunInput[] = [];
  const adapter: EngineAdapter = {
    run(input) {
      inputs.push(input);
      return fn(input, registry);
    },
  };
  return { adapter, inputs };
};

const waitAbort = (signal: AbortSignal) =>
  new Promise<void>((r) => (signal.aborted ? r() : signal.addEventListener("abort", () => r(), { once: true })));

function request(over: Partial<RunRequest & { vault: string }> = {}): RunRequest & { vault: string } {
  return { engine: "claude", model: "claude-opus-5-5", message: "hi", runId: "r1", threadId: "t1", vault: "t", attachments: [], ...over };
}

async function collect(it: AsyncIterable<AgUiEvent>): Promise<AgUiEvent[]> {
  const out: AgUiEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const types = (evs: AgUiEvent[]) => evs.map((e) => e.type);

describe("runAgent", () => {
  it("streams RUN_STARTED, TEXT_MESSAGE_*, tool CUSTOM events, RUN_FINISHED with sessionId and stats", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const sid = randomUUID();
    let cwdDuring = "";
    const { adapter, inputs } = fake(async function* (input, reg) {
      cwdDuring = input.cwd;
      expect(fs.statSync(input.cwd).isDirectory()).toBe(true);
      yield { type: "session", sessionId: sid };
      yield { type: "text", delta: "Hel" };
      yield { type: "text", delta: "lo" };
      // A tool call against the run, as the MCP route would do.
      const run = reg.byToken(input.mcp.token)!;
      run.stats.toolCalls += 1;
      run.emit({ type: EventType.CUSTOM, name: CUSTOM_AGENT_TRAIL, value: { slug: "A", kind: "visited", order: 0 } });
      yield { type: "text_end" };
      yield { type: "text", delta: "Second" };
      yield { type: "text_end" };
      yield { type: "usage", inputTokens: 10, outputTokens: 5 };
    }, registry);

    const evs = await collect(
      runAgent(request(), { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal })
    );

    expect(evs[0]).toMatchObject({ type: EventType.RUN_STARTED, threadId: "t1", runId: "r1" });
    const last = evs.at(-1)!;
    expect(last).toMatchObject({
      type: EventType.RUN_FINISHED,
      threadId: "t1",
      runId: "r1",
      result: { sessionId: sid, aborted: false, stats: { toolCalls: 1, charsRead: 0, inputTokens: 10, outputTokens: 5 } },
    });
    expect(evs.some((e) => e.type === EventType.CUSTOM && e.name === CUSTOM_AGENT_TRAIL)).toBe(true);

    const text = evs.filter((e) => e.type.startsWith("TEXT_MESSAGE")) as Array<AgUiEvent & { messageId: string; delta?: string }>;
    expect(types(text)).toEqual([
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
    ]);
    expect(text.slice(0, 4).every((e) => e.messageId === text[0].messageId)).toBe(true);
    expect(text[4].messageId).not.toBe(text[0].messageId);
    expect(text.filter((e) => e.delta).map((e) => e.delta).join("")).toBe("HelloSecond");

    // Adapter input
    expect(inputs[0]).toMatchObject({ model: "claude-opus-5-5", prompt: "hi", images: [], binary: "/bin/claude", sessionId: undefined });
    expect(inputs[0].mcp.url).toMatch(/\/api\/agent\/mcp$/);
    expect(inputs[0].systemPrompt).toContain('"t"');
    // Cleanup: cwd removed, slot freed, token invalid, signal aborted.
    expect(fs.existsSync(cwdDuring)).toBe(false);
    expect(registry.byToken(inputs[0].mcp.token)).toBeUndefined();
    expect(inputs[0].signal.aborted).toBe(true);
    expect(() => registry.finish(registry.create("t").id)).not.toThrow();
  });

  it("adapter error event -> RUN_ERROR with code, keeps prior text events", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {
      yield { type: "text", delta: "partial" };
      yield { type: "error", message: "rate limited", code: "quota" };
      yield { type: "text", delta: "never" };
    }, registry);
    const evs = await collect(
      runAgent(request(), { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal })
    );
    expect(types(evs)).toEqual([
      EventType.RUN_STARTED,
      EventType.TEXT_MESSAGE_START,
      EventType.TEXT_MESSAGE_CONTENT,
      EventType.TEXT_MESSAGE_END,
      EventType.RUN_ERROR,
    ]);
    expect(evs.at(-1)).toMatchObject({ message: "rate limited", code: "quota" });
    expect(() => registry.create("t")).not.toThrow();
  });

  it("an adapter that throws -> RUN_ERROR and the slot is freed", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {
      yield { type: "text", delta: "x" };
      throw new Error("boom");
    }, registry);
    const evs = await collect(
      runAgent(request(), { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal })
    );
    expect(evs.at(-1)).toMatchObject({ type: EventType.RUN_ERROR, message: "boom" });
    expect(() => registry.create("t")).not.toThrow();
  });

  it("timeout aborts the adapter signal and ends with RUN_FINISHED aborted:true", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter, inputs } = fake(async function* (input) {
      yield { type: "text", delta: "thinking" };
      await waitAbort(input.signal);
    }, registry);
    const evs = await collect(
      runAgent(request(), {
        registry,
        adapters: { claude: adapter, codex: adapter, gemini: adapter },
        engines: ENGINES,
        timeoutMs: 30,
        signal: new AbortController().signal,
      })
    );
    expect(inputs[0].signal.aborted).toBe(true);
    expect(evs.at(-2)).toMatchObject({ type: EventType.TEXT_MESSAGE_END });
    expect(evs.at(-1)).toMatchObject({ type: EventType.RUN_FINISHED, result: { aborted: true } });
    expect(() => registry.create("t")).not.toThrow();
  });

  it("an adapter that ignores abort still ends the run on timeout", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {
      await new Promise(() => {}); // never resolves
    }, registry);
    const evs = await collect(
      runAgent(request(), {
        registry,
        adapters: { claude: adapter, codex: adapter, gemini: adapter },
        engines: ENGINES,
        timeoutMs: 20,
        signal: new AbortController().signal,
      })
    );
    expect(evs.at(-1)).toMatchObject({ type: EventType.RUN_FINISHED, result: { aborted: true } });
    expect(() => registry.create("t")).not.toThrow();
  });

  it("client abort (request signal) aborts the adapter and frees the slot: a following create() succeeds", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const client = new AbortController();
    const { adapter, inputs } = fake(async function* (input) {
      yield { type: "text", delta: "a" };
      await waitAbort(input.signal);
    }, registry);
    const run = runAgent(request(), {
      registry,
      adapters: { claude: adapter, codex: adapter, gemini: adapter },
      engines: ENGINES,
      signal: client.signal,
    });
    const it = run[Symbol.asyncIterator]();
    expect((await it.next()).value).toMatchObject({ type: EventType.RUN_STARTED });
    expect((await it.next()).value).toMatchObject({ type: EventType.TEXT_MESSAGE_START });
    expect(() => registry.create("t")).toThrow(BusyError);

    client.abort();
    expect(inputs[0].signal.aborted).toBe(true);
    // The slot is freed once the run's CLI processes have exited (none here), without draining the stream.
    await run.released;
    expect(registry.byToken(inputs[0].mcp.token)).toBeUndefined();
    const next = registry.create("t"); // slot already free, before the stream is drained
    registry.finish(next.id);
    await it.return?.();
    expect(fs.existsSync(inputs[0].cwd)).toBe(false);
  });

  it("return() before the first next() still frees the slot", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {}, registry);
    const it = runAgent(request(), {
      registry,
      adapters: { claude: adapter, codex: adapter, gemini: adapter },
      engines: ENGINES,
      signal: new AbortController().signal,
    })[Symbol.asyncIterator]();
    expect(() => registry.create("t")).toThrow(BusyError);
    await it.return?.();
    expect(() => registry.create("t")).not.toThrow();
  });

  it("throws BusyError synchronously when the registry is full", () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {}, registry);
    const deps = { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal };
    const first = runAgent(request(), deps);
    expect(() => runAgent(request(), deps)).toThrow(BusyError);
    void first[Symbol.asyncIterator]().return?.();
  });

  it("second turn with same sessionId gets already_read for a section read in turn one", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const sid = randomUUID();
    const codes: (string | null)[] = [];
    const { adapter } = fake(async function* (input, reg) {
      yield { type: "session", sessionId: sid };
      const run = reg.byToken(input.mcp.token)!;
      try {
        readSection(index, "A", run.ledger, "details");
        codes.push(null);
      } catch (e) {
        codes.push((e as ToolError).code);
      }
      yield { type: "text", delta: "ok" };
    }, registry);
    const deps = { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal };

    await collect(runAgent(request(), deps)); // turn 1: fresh read-set
    await collect(runAgent(request({ sessionId: sid }), deps)); // turn 2: same conversation
    await collect(runAgent(request(), deps)); // new conversation: fresh read-set again
    expect(codes).toEqual([null, "already_read", null]);
    expect(getConversationReadSet("t", sid)?.has("A#details")).toBe(true);
    // Read-sets are per vault.
    expect(getConversationReadSet("other", sid)).toBeUndefined();
  });

  it(`keeps at most ${CONVERSATION_CAP} conversation read-sets (LRU)`, async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const ids = Array.from({ length: CONVERSATION_CAP + 1 }, () => randomUUID());
    let i = 0;
    const { adapter } = fake(async function* () {
      yield { type: "session", sessionId: ids[i++] };
    }, registry);
    const deps = { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal };
    await collect(runAgent(request({ vault: "lru" }), deps));
    for (let k = 1; k <= CONVERSATION_CAP; k++) {
      if (k === CONVERSATION_CAP) expect(getConversationReadSet("lru", ids[0])).toBeDefined(); // touch: now most recent
      await collect(runAgent(request({ vault: "lru" }), deps));
    }
    expect(getConversationReadSet("lru", ids[0])).toBeDefined();
    expect(getConversationReadSet("lru", ids[1])).toBeUndefined();
    expect(getConversationReadSet("lru", ids[CONVERSATION_CAP])).toBeDefined();
  });
});

it("composes context and passes only images to the adapter", async () => {
  const registry = new RunRegistry({ maxConcurrent: 1 });
  const { adapter, inputs } = fake(async function* () {}, registry);
  const data = Buffer.from([0xff, 0xd8, 0xff]);
  await collect(runAgent(request({
    mentionBlock: "References",
    attachments: [
      { kind: "text", name: "a.txt", text: "hello", size: 5 },
      { kind: "image", name: "a.jpg", mime: "image/jpeg", data, size: 3 },
    ],
  }), { registry, adapters: { claude: adapter, codex: adapter, gemini: adapter }, engines: ENGINES, signal: new AbortController().signal }));
  expect(inputs[0].prompt).toBe('References\n\n<attachment name="a.txt">\nhello\n</attachment>\n\nhi');
  expect(inputs[0].images).toEqual([{ mime: "image/jpeg", data }]);
});

describe("parseRunRequest", () => {
  const base = { engine: "claude", model: "claude-opus-5-5", message: "hi", runId: "r", threadId: "t" };
  const attachment = { name: "a.txt", mime: "text/plain", data: Buffer.from("hello").toString("base64") };
  it("returns invalid_attachment with validator detail", () => {
    expect(parseRunRequest({ ...base, attachments: {} }, ENGINES)).toEqual({
      ok: false, error: "invalid_attachment", detail: "Attachments must be an array.",
    });
  });
  it("message cap ignores composed context", () => {
    const result = parseRunRequest({ ...base, message: "x".repeat(4000), attachments: [attachment] }, ENGINES);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.req.attachments).toEqual([{ kind: "text", name: "a.txt", text: "hello", size: 5 }]);
  });
  it.each(["", "   "])("defaults empty message %j with attachments", message => {
    const result = parseRunRequest({ ...base, message, attachments: [attachment] }, ENGINES);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.req.message).toBe("Analyse the attached file(s).");
  });
  it("rejects empty message without attachments", () => {
    expect(parseRunRequest({ ...base, message: "", attachments: [] }, ENGINES)).toEqual({ ok: false, error: "empty_message" });
  });
  const err = (b: unknown) => {
    const p = parseRunRequest(b, ENGINES);
    return p.ok ? null : p.error;
  };
  it("accepts a valid request and rejects bad fields", () => {
    expect(parseRunRequest({ ...base, sessionId: randomUUID() }, ENGINES).ok).toBe(true);
    expect(err(null)).toBe("invalid_body");
    expect(err({ ...base, engine: "gpt" })).toBe("unknown_engine");
    expect(err({ ...base, model: "x" })).toBe("unknown_model");
    expect(err({ ...base, message: "   " })).toBe("empty_message");
    expect(err({ ...base, message: "x".repeat(4001) })).toBe("message_too_long");
    expect(parseRunRequest({ ...base, message: "x".repeat(4000) }, ENGINES).ok).toBe(true);
    expect(err({ ...base, sessionId: "--enable=shell_tool" })).toBe("invalid_session_id");
    expect(err({ ...base, runId: "" })).toBe("invalid_run_id");
    expect(err({ ...base, threadId: "t".repeat(129) })).toBe("invalid_thread_id");
    expect(err({ ...base, engine: "codex", model: "gpt-6.1-sol" })).toBe("chưa cài codex");
  });
  it("rejects image attachments when engine.supportsImages is false and allows text attachments", () => {
    const geminiEngines: EngineInfo[] = [
      {
        id: "gemini",
        label: "Gemini",
        available: true,
        supportsImages: false,
        binary: "/bin/gemini",
        models: [{ id: "gemini-2.5-pro", label: "gemini-2.5-pro" }],
      },
    ];
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    const pngAttachment = { name: "img.png", mime: "image/png", data: pngBase64 };
    const mdAttachment = { name: "note.md", mime: "text/markdown", data: Buffer.from("# hi").toString("base64") };

    expect(
      parseRunRequest({ ...base, engine: "gemini", model: "gemini-2.5-pro", attachments: [pngAttachment] }, geminiEngines)
    ).toEqual({
      ok: false,
      error: "images_not_supported",
      detail: "Gemini does not support image attachments.",
    });

    const okResult = parseRunRequest(
      { ...base, engine: "gemini", model: "gemini-2.5-pro", attachments: [mdAttachment] },
      geminiEngines
    );
    expect(okResult.ok).toBe(true);
  });
});

describe("runAgent MCP ownership", () => {
  it("fails the run before the adapter when the MCP callback is not this server, and frees the slot", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter, inputs } = fake(async function* () {
      yield { type: "text", delta: "x" };
    }, registry);
    const evs = await collect(
      runAgent(request(), {
        registry,
        adapters: { claude: adapter, codex: adapter, gemini: adapter },
        engines: ENGINES,
        signal: new AbortController().signal,
        ensureMcp: async () => ({ ok: false, reason: "MCP callback không trỏ về chính server" }),
      })
    );
    expect(inputs).toHaveLength(0);
    const last = evs[evs.length - 1] as { type: string; message?: string };
    expect(last.type).toBe(EventType.RUN_ERROR);
    expect(last.message).toContain("MCP callback");
    expect(() => registry.create("t")).not.toThrow();
  });
});

describe("runAgent run-slot lifecycle follows the CLI child processes", () => {
  /** Stub CLI: on SIGTERM it keeps running for 1 s, then exits. Prints "ready" once the handler is set. */
  const STUB = `process.on("SIGTERM",()=>setTimeout(()=>process.exit(0),1000));setInterval(()=>{},1e3);process.stdout.write("ready\\n");`;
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
  const alive = (pid: number | undefined) => {
    if (pid === undefined) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it("cancel loops never exceed maxConcurrent live children", async () => {
    const registry = new RunRegistry({ maxConcurrent: 2 });
    let onReady: () => void = () => {};
    const { adapter } = fake(async function* (input) {
      const child = spawn(process.execPath, ["-e", STUB], { stdio: ["ignore", "pipe", "inherit"] });
      children.push(child);
      input.processes?.track(child);
      await once(child.stdout!, "data");
      onReady();
      yield { type: "text", delta: "x" };
      await waitAbort(input.signal);
    }, registry);

    let maxAlive = 0;
    for (let i = 0; i < 6; i++) {
      const client = new AbortController();
      const ready = new Promise<void>((r) => (onReady = r));
      let it: ReturnType<typeof runAgent>;
      expect(() => {
        it = runAgent(request({ runId: `r${i}` }), {
          registry,
          adapters: { claude: adapter, codex: adapter, gemini: adapter },
          engines: ENGINES,
          signal: client.signal,
        });
      }).not.toThrow();
      maxAlive = Math.max(maxAlive, children.filter((c) => alive(c.pid)).length);
      const drained = collect(it!);
      await ready;
      client.abort();
      await it!.released;
      await drained;
    }
    expect(children).toHaveLength(6);
    expect(maxAlive).toBeLessThanOrEqual(2);
  }, 30_000);

  it("timeout frees the slot while the consumer is paused", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {
      yield { type: "text", delta: "x" };
      await new Promise(() => {}); // hangs, ignores abort
    }, registry);
    const run = runAgent(request(), {
      registry,
      adapters: { claude: adapter, codex: adapter, gemini: adapter },
      engines: ENGINES,
      timeoutMs: 100,
      signal: new AbortController().signal,
    });
    const iter = run[Symbol.asyncIterator]();
    expect((await iter.next()).value).toMatchObject({ type: EventType.RUN_STARTED });
    expect((await iter.next()).value).toMatchObject({ type: EventType.TEXT_MESSAGE_START });
    // The consumer stops reading here.
    await new Promise((r) => setTimeout(r, 200));
    const next = registry.create("t");
    registry.finish(next.id);
    await expect(run.released).resolves.toBeUndefined();
  });

  it("a signal aborted before runAgent spawns nothing and still releases the slot", async () => {
    const registry = new RunRegistry({ maxConcurrent: 1 });
    let spawns = 0;
    const { adapter } = fake(async function* (input) {
      if (input.signal.aborted) return;
      spawns++;
      yield { type: "text", delta: "x" };
    }, registry);
    const client = new AbortController();
    client.abort();
    const run = runAgent(request(), {
      registry,
      adapters: { claude: adapter, codex: adapter, gemini: adapter },
      engines: ENGINES,
      signal: client.signal,
    });
    expect(run.released).toBeInstanceOf(Promise);
    await run.released;
    expect(() => registry.finish(registry.create("t").id)).not.toThrow();
    const evs = await collect(run);
    expect(evs.at(-1)).toMatchObject({ type: EventType.RUN_FINISHED, result: { aborted: true } });
    expect(spawns).toBe(0);
  });

  it("a failing release from an abort or timeout is logged, not an unhandled rejection", async () => {
    class ThrowingRegistry extends RunRegistry {
      override finish(): void {
        throw new Error("finish failed");
      }
    }
    const registry = new ThrowingRegistry({ maxConcurrent: 1 });
    const { adapter } = fake(async function* () {}, registry);
    const unhandled: unknown[] = [];
    const onUnhandled = (r: unknown) => unhandled.push(r);
    process.on("unhandledRejection", onUnhandled);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const client = new AbortController();
      client.abort();
      const run = runAgent(request(), {
        registry,
        adapters: { claude: adapter, codex: adapter, gemini: adapter },
        engines: ENGINES,
        signal: client.signal,
      });
      await run.released;
      await new Promise((r) => setTimeout(r, 50));
      expect(unhandled).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("release failed"), expect.any(Error));
    } finally {
      process.off("unhandledRejection", onUnhandled);
      warn.mockRestore();
    }
  });
});
