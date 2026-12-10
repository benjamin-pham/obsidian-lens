// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAnswer, startRun } from "@/lib/agent/client";
import { useAgentStore } from "@/stores/agent-store";

const S = () => useAgentStore.getState();
const enc = new TextEncoder();

function sseResponse(chunks: string[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
  return new Response(stream, { status: 200 });
}
const flush = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => S().reset("demo"));
afterEach(() => vi.unstubAllGlobals());

describe("agent client", () => {
  it("client parses SSE split across chunk boundaries and calls applyEvent per event", async () => {
    const e1 = JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", messageId: "m", delta: "Hi" });
    const e2 = JSON.stringify({ type: "CUSTOM", name: "open_note", value: { slug: "n/a", quote: "q" } });
    const e3 = JSON.stringify({ type: "RUN_FINISHED", result: { sessionId: "sid", stats: { toolCalls: 0, charsRead: 0 }, aborted: false } });
    const all = `data: ${e1}\n\ndata: ${e2}\n\ndata: ${e3}\n\n`;
    const cut = [7, 40, all.length - 5];
    const chunks = [all.slice(0, cut[0]), all.slice(cut[0], cut[1]), all.slice(cut[1], cut[2]), all.slice(cut[2])];
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(chunks));
    vi.stubGlobal("fetch", fetchMock);
    const onOpenNote = vi.fn();
    startRun({ vault: "my vault", text: "q?", onOpenNote });
    await flush();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v/my%20vault/agent/run");
    // application/json forces a CORS preflight; the run route rejects anything else (415).
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json" } });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ message: "q?", threadId: S().threadId });
    expect(S().items.find((i) => i.kind === "assistant")).toMatchObject({ text: "Hi" });
    expect(onOpenNote).toHaveBeenCalledWith("n/a");
    expect(S().pendingHighlight?.slug).toBe("n/a");
    expect(S().sessionId).toBe("sid");
    expect(S().status).toBe("idle");
  });

  it("client maps HTTP 429 to error item 'Đang bận, thử lại sau'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"busy"}', { status: 429 })));
    startRun({ vault: "demo", text: "again", onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "Đang bận, thử lại sau", retryText: "again" });
    expect(S().status).toBe("idle");
  });

  it("abort() aborts the fetch and sets status idle", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_u: string, init: RequestInit) => {
        signal = init.signal as AbortSignal;
        return new Promise((_res, rej) => signal!.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))));
      }),
    );
    const h = startRun({ vault: "demo", text: "x", onOpenNote: vi.fn() });
    expect(S().status).toBe("running");
    h.abort();
    await flush();
    expect(signal!.aborted).toBe(true);
    expect(S().status).toBe("idle");
    expect(S().items.some((i) => i.kind === "error")).toBe(false);
  });
});

describe("renderAnswer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the markdown as JSON and returns the html", async () => {
    const fetchMock = vi.fn(async () => Response.json({ html: "<p>x</p>" }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(renderAnswer("demo vault", "m")).resolves.toBe("<p>x</p>");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v/demo%20vault/agent/render");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(init.body).toBe('{"markdown":"m"}');
  });

  it("returns null on an error status, a network error or empty html", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "x" }, { status: 500 })));
    await expect(renderAnswer("v", "m")).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    await expect(renderAnswer("v", "m")).resolves.toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ html: "" })));
    await expect(renderAnswer("v", "m")).resolves.toBeNull();
  });
});
