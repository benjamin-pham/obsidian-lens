// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAnswer, startRun } from "@/lib/agent/client";
import type { PendingAttachment } from "@/lib/agent/attachment-client";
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

  it("client maps HTTP 429 to error item 'Busy, try again later'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"busy"}', { status: 429 })));
    startRun({ vault: "demo", text: "again", onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "Busy, try again later", retryText: "again" });
    expect(S().status).toBe("idle");
  });

  it("sends attachments as base64 and keeps only their metadata on the user item", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["hello"], "n.md") }];
    startRun({ vault: "demo", text: "sum", attachments, onOpenNote: vi.fn() });
    await flush();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.attachments).toEqual([{ name: "n.md", mime: "text/markdown", data: btoa("hello") }]);
    const user = S().items.find((i) => i.kind === "user");
    expect(user).toMatchObject({ text: "sum", attachments: [{ name: "n.md", kind: "text", size: 5 }] });
    expect(JSON.stringify(user)).not.toContain(btoa("hello"));
    expect((user as { attachments: object[] }).attachments[0]).toEqual({ name: "n.md", kind: "text", size: 5 });
    expect(S().draft).toBeNull();
  });

  it("omits attachments from the body when there are none", async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    startRun({ vault: "demo", text: "q", onOpenNote: vi.fn() });
    await flush();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty("attachments");
    expect(S().items.find((i) => i.kind === "user")).not.toHaveProperty("attachments");
  });

  it("on a 400 shows the detail and keeps text and files as the draft", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ error: "invalid_attachment", detail: "Images must be at most 4 MB." }, { status: 400 })),
    );
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["x"], "n.md") }];
    startRun({ vault: "demo", text: "look", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "Images must be at most 4 MB." });
    expect(S().draft).toEqual({ text: "look", attachments });
    expect(S().takeDraft()).toEqual({ text: "look", attachments });
    expect(S().draft).toBeNull();
  });

  it("keeps the draft on a 429 too", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"busy"}', { status: 429 })));
    startRun({ vault: "demo", text: "again", onOpenNote: vi.fn() });
    await flush();
    expect(S().draft).toEqual({ text: "again", attachments: [] });
  });

  it("keeps text and files as the draft on a 5xx", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "boom" }, { status: 500 })));
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["x"], "n.md") }];
    startRun({ vault: "demo", text: "x", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "boom" });
    expect(S().draft).toEqual({ text: "x", attachments });
  });

  it("keeps the draft when the request fails on the network", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["x"], "n.md") }];
    startRun({ vault: "demo", text: "", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "offline" });
    expect(S().draft).toEqual({ text: "", attachments });
  });

  it("keeps the draft when a file cannot be read", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    class FailingReader {
      error = new Error("Cannot read n.md");
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
    vi.stubGlobal("FileReader", FailingReader);
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["x"], "n.md") }];
    startRun({ vault: "demo", text: "read", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "Cannot read n.md" });
    expect(S().draft).toEqual({ text: "read", attachments });
  });

  it("restores the draft on a RUN_ERROR that arrives before any output", async () => {
    const err = JSON.stringify({ type: "RUN_ERROR", message: "Cannot prepare the image.", code: "exit" });
    const started = JSON.stringify({ type: "RUN_STARTED", threadId: "t", runId: "r" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([`data: ${started}\n\ndata: ${err}\n\n`])));
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "image", file: new File(["x"], "p.png") }];
    startRun({ vault: "demo", text: "see", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "Cannot prepare the image." });
    expect(S().items.filter((i) => i.kind === "error")).toHaveLength(1);
    expect(S().draft).toEqual({ text: "see", attachments });
    expect(S().status).toBe("idle");
  });

  it("does not restore the draft on a RUN_ERROR after assistant output", async () => {
    const text = JSON.stringify({ type: "TEXT_MESSAGE_CONTENT", messageId: "m", delta: "Partial" });
    const err = JSON.stringify({ type: "RUN_ERROR", message: "timeout" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([`data: ${text}\n\ndata: ${err}\n\n`])));
    const attachments: PendingAttachment[] = [{ id: "a1", kind: "text", file: new File(["x"], "n.md") }];
    startRun({ vault: "demo", text: "q", attachments, onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "timeout", retryText: "q" });
    expect(S().draft).toBeNull();
  });

  it("does not restore the draft on a RUN_ERROR after a tool call", async () => {
    const tool = JSON.stringify({ type: "TOOL_CALL_START", toolCallId: "t1", toolCallName: "search_vault" });
    const err = JSON.stringify({ type: "RUN_ERROR", message: "timeout" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse([`data: ${tool}\n\ndata: ${err}\n\n`])));
    startRun({ vault: "demo", text: "q", onOpenNote: vi.fn() });
    await flush();
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "timeout" });
    expect(S().draft).toBeNull();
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
