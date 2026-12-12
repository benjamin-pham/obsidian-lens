import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { RunRegistry, type Run } from "@/lib/agent/run-bus";
import { EventType, type AgUiEvent } from "@/lib/agent/ag-ui";
import { createMcpPostHandler } from "@/app/api/agent/mcp/route";

let tmp: string;
let index: VaultIndex;
let registry: RunRegistry;
let run: Run;
let handler: (req: Request) => Promise<Response>;
const prevFlag = process.env.AGENT_ENABLED;

function w(rel: string, body: string) {
  const f = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-route-"));
  w("Hub.md", "# Hub\nHub of graph things. [[A]] [[B]]\n");
  w("A.md", "# A\nAlpha talks about graph view.\n## Details\nmore graph\n");
  w("B.md", "# B\nBeta graph note.\n");
  for (let i = 0; i < 10; i++) w(`R/N${i}.md`, `# N${i}\n## S\nbody ${i}\n`);
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (prevFlag === undefined) delete process.env.AGENT_ENABLED;
  else process.env.AGENT_ENABLED = prevFlag;
});

beforeEach(() => {
  process.env.AGENT_ENABLED = "1";
  registry = new RunRegistry();
  run = registry.create("t");
  handler = createMcpPostHandler({ registry, load: async () => index });
});
afterEach(() => registry.finish(run.id));

it("rejects a rebound Host with 403 before bearer auth", async () => {
  process.env.AGENT_ENABLED = "1";
  const handler = createMcpPostHandler({ registry: new RunRegistry(), load: async () => index });
  const run = { token: "x" };
  const req = new Request("http://evil.example/api/agent/mcp", {
    method: "POST",
    headers: { host: "evil.example", "content-type": "application/json", authorization: `Bearer ${run.token}` },
    body: "{}",
  });
  expect((await handler(req)).status).toBe(403);
});

let rpcId = 0;
function rpc(method: string, params: unknown, token: string | null = run.token): Request {
  const headers: Record<string, string> = {
    host: "127.0.0.1:3000",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return new Request("http://127.0.0.1:3000/api/agent/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
}

type CallResult = { isError?: boolean; content: { type: string; text: string }[] };

async function call(name: string, args: Record<string, unknown>): Promise<CallResult> {
  const res = await handler(rpc("tools/call", { name, arguments: args }));
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await res.json();
  return body.result as CallResult;
}

/** Closes the run's stream and collects every queued event. */
async function drain(r: Run): Promise<AgUiEvent[]> {
  r.close();
  const out: AgUiEvent[] = [];
  for await (const e of r.events()) out.push(e);
  return out;
}

const payload = (r: CallResult) => JSON.parse(r.content[0].text);

describe("POST /api/agent/mcp", () => {
  it("returns 404 when AGENT_ENABLED is not '1'", async () => {
    delete process.env.AGENT_ENABLED;
    const res = await handler(rpc("tools/list", {}));
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("returns 401 without bearer, with unknown token, and after registry.finish", async () => {
    expect((await handler(rpc("tools/list", {}, null))).status).toBe(401);
    expect((await handler(rpc("tools/list", {}, "nope"))).status).toBe(401);
    const token = run.token;
    expect((await handler(rpc("tools/list", {}, token))).status).toBe(200);
    registry.finish(run.id);
    const res = await handler(rpc("tools/list", {}, token));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("tools/list returns the 7 tool names", async () => {
    const res = await handler(rpc("tools/list", {}));
    expect(res.status).toBe(200);
    const body = await res.json();
    const names = body.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(
      ["get_neighbors", "get_outline", "open_note", "read_section", "search_vault", "show_sources", "vault_map"].sort()
    );
    const read = body.result.tools.find((t: { name: string }) => t.name === "read_section");
    expect(read.description).toMatch(/6,000/);
  });

  it("tools/call search_vault returns results and emits TOOL_CALL_START..RESULT then agent_trail visited events on the run", async () => {
    const r = await call("search_vault", { query: "graph" });
    expect(r.isError).toBeFalsy();
    const results = payload(r).results as { slug: string }[];
    expect(results.length).toBeGreaterThan(0);
    expect(run.stats.toolCalls).toBe(1);
    const events = await drain(run);
    const types = events.map((e) => e.type);
    expect(types.slice(0, 4)).toEqual([
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_RESULT,
    ]);
    const start = events[0] as { toolCallName: string; toolCallId: string };
    expect(start.toolCallName).toBe("search_vault");
    expect(JSON.parse((events[1] as { delta: string }).delta)).toEqual({ query: "graph" });
    expect((events[3] as { content: string }).content).toBe(`${results.length} results`);
    const trail = events.slice(4) as { type: string; name: string; value: { slug: string; kind: string } }[];
    expect(trail.length).toBe(results.length);
    for (const e of trail) {
      expect(e.type).toBe(EventType.CUSTOM);
      expect(e.name).toBe("agent_trail");
      expect(e.value.kind).toBe("visited");
    }
    expect(trail.map((e) => e.value.slug).sort()).toEqual(results.map((x) => x.slug).sort());
  });

  it("tools/call read_section past budget returns isError with budget_exceeded and the run is still open", async () => {
    for (let i = 0; i < 8; i++) {
      const r = await call("read_section", { path: `R/N${i}` });
      expect(r.isError).toBeFalsy();
    }
    const r = await call("read_section", { path: "R/N8" });
    expect(r.isError).toBe(true);
    expect(payload(r).error).toBe("budget_exceeded");
    expect(registry.byToken(run.token)).toBe(run);
    expect(run.stats.toolCalls).toBe(9);
    // Still usable afterwards.
    const ok = await call("get_outline", { path: "A" });
    expect(ok.isError).toBeFalsy();
    const events = await drain(run);
    const reads = events.filter(
      (e) => e.type === EventType.CUSTOM && (e as { value: { kind: string } }).value.kind === "read"
    );
    expect(reads.length).toBe(8);
  });

  it("tools/call open_note with unknown path returns isError not_found and emits no open_note event", async () => {
    const r = await call("open_note", { path: "nope", quote: "x" });
    expect(r.isError).toBe(true);
    expect(payload(r).error).toBe("not_found");
    const ok = await call("open_note", { path: "A.md", quote: "Alpha talks", heading: "A" });
    expect(ok.isError).toBeFalsy();
    const events = await drain(run);
    const opens = events.filter((e) => e.type === EventType.CUSTOM && (e as { name: string }).name === "open_note");
    expect(opens).toHaveLength(1);
    expect((opens[0] as { value: unknown }).value).toEqual({ slug: "A", quote: "Alpha talks", heading: "A" });
    const trail = events.filter((e) => e.type === EventType.CUSTOM && (e as { name: string }).name === "agent_trail");
    expect((trail[0] as { value: { slug: string; kind: string } }).value).toMatchObject({ slug: "A", kind: "opened" });
  });

  it("tools/call show_sources emits one CUSTOM a2ui event with unknown paths dropped", async () => {
    const r = await call("show_sources", {
      sources: [
        { path: "A", quote: "Alpha talks" },
        { path: "missing", quote: "zzz" },
        { path: "B.md", quote: "Beta graph", heading: "B" },
      ],
    });
    expect(r.isError).toBeFalsy();
    const events = await drain(run);
    const a2ui = events.filter((e) => e.type === EventType.CUSTOM && (e as { name: string }).name === "a2ui");
    expect(a2ui).toHaveLength(1);
    const msgs = (a2ui[0] as { value: Record<string, unknown>[] }).value;
    const comps = (msgs[1].updateComponents as { components: { component: string; action?: { event: { context: { path: string } } } }[] }).components;
    const paths = comps.filter((c) => c.component === "Button").map((c) => c.action!.event.context.path);
    expect(paths).toEqual(["A", "B"]);
  });

  it("tools/call get_neighbors with path '../../etc/passwd' returns isError not_found", async () => {
    const r = await call("get_neighbors", { path: "../../etc/passwd" });
    expect(r.isError).toBe(true);
    expect(payload(r).error).toBe("not_found");
  });

  it("over-long string inputs are rejected by the schema (quote > 2000, query > 500, heading > 500)", async () => {
    const rejected = async (name: string, args: Record<string, unknown>) => {
      const res = await handler(rpc("tools/call", { name, arguments: args }));
      const body = await res.json();
      // Either a JSON-RPC error or a tool result flagged isError (SDK version dependent).
      return Boolean(body.error) || body.result?.isError === true;
    };
    expect(await rejected("open_note", { path: "A", quote: "q".repeat(2001) })).toBe(true);
    expect(await rejected("open_note", { path: "A", quote: "Alpha", heading: "h".repeat(501) })).toBe(true);
    expect(await rejected("search_vault", { query: "g".repeat(501) })).toBe(true);
    expect(await rejected("show_sources", { sources: [{ path: "A", quote: "q".repeat(2001) }] })).toBe(true);
    expect(await rejected("read_section", { path: "A", section: "s".repeat(501) })).toBe(true);
    expect(await rejected("open_note", { path: "A", quote: "q".repeat(2000) })).toBe(false);
    const events = await drain(run);
    const opens = events.filter((e) => e.type === EventType.CUSTOM && (e as { name: string }).name === "open_note");
    expect(opens).toHaveLength(1);
  });
});
