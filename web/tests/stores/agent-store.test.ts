// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventType, type AgUiEvent } from "@/lib/agent/ag-ui";
import { useAgentStore, AGENT_PREFS_KEY } from "@/stores/agent-store";
import { listSessions } from "@/lib/agent/chat-history";

const ev = (e: Record<string, unknown>) => e as unknown as AgUiEvent;
const S = () => useAgentStore.getState();

beforeEach(() => {
  S().reset("demo");
  S().beginRun("r1", "hello");
});

describe("agent store", () => {
  it("beginRun stamps the user message with its send time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T06:20:00Z"));
    S().beginRun("r9", "when?");
    vi.useRealTimers();
    const user = S().items.at(-1)!;
    expect(user).toMatchObject({ kind: "user", text: "when?", createdAt: Date.parse("2026-12-10T06:20:00Z") });
  });

  it("TEXT_MESSAGE_CONTENT deltas accumulate into one assistant item", () => {
    S().applyEvent("r1", ev({ type: EventType.TEXT_MESSAGE_START, messageId: "m1", role: "assistant" }));
    S().applyEvent("r1", ev({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: "m1", delta: "Hel" }));
    S().applyEvent("r1", ev({ type: EventType.TOOL_CALL_START, toolCallId: "t1", toolCallName: "search_vault" }));
    S().applyEvent("r1", ev({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: "m1", delta: "lo" }));
    S().applyEvent("r1", ev({ type: EventType.TEXT_MESSAGE_END, messageId: "m1" }));
    const a = S().items.filter((i) => i.kind === "assistant");
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ text: "Hello", done: true });
    expect(S().items.some((i) => i.kind === "tool")).toBe(true);
  });

  it("events for an old runId after reset() are ignored (items and trail unchanged)", () => {
    S().reset("demo");
    S().beginRun("r2", "new");
    const before = { items: S().items, trail: S().trail };
    S().applyEvent("r1", ev({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: "m1", delta: "x" }));
    S().applyEvent("r1", ev({ type: EventType.CUSTOM, name: "agent_trail", value: { slug: "a", kind: "read", order: 1 } }));
    S().applyEvent("r1", ev({ type: EventType.RUN_FINISHED, result: { sessionId: "s", stats: { toolCalls: 0, charsRead: 0 } } }));
    expect(S().items).toBe(before.items);
    expect(S().trail).toBe(before.trail);
    expect(S().sessionId).toBeUndefined();
  });

  it("agent_trail upserts by slug keeping strongest kind", () => {
    const t = (kind: string, order: number) =>
      S().applyEvent("r1", ev({ type: EventType.CUSTOM, name: "agent_trail", value: { slug: "a", kind, order } }));
    t("read", 1);
    t("opened", 2);
    t("visited", 3);
    expect(S().trail).toEqual([{ slug: "a", kind: "opened", order: 1 }]);
  });

  it("open_note requests a highlight; a2ui pushes an item", () => {
    S().applyEvent("r1", ev({ type: EventType.CUSTOM, name: "open_note", value: { slug: "a", quote: "q" } }));
    expect(S().pendingHighlight).toMatchObject({ slug: "a", quote: "q", nonce: 1 });
    S().applyEvent("r1", ev({ type: EventType.CUSTOM, name: "a2ui", value: [{ version: "v0.9" }] }));
    expect(S().items.at(-1)?.kind).toBe("a2ui");
  });

  it("RUN_FINISHED stores sessionId and appends stats; RUN_ERROR appends error with retryText", () => {
    S().applyEvent("r1", ev({ type: EventType.RUN_FINISHED, result: { sessionId: "sid", stats: { toolCalls: 2, charsRead: 5 }, aborted: false } }));
    expect(S().sessionId).toBe("sid");
    expect(S().status).toBe("idle");
    expect(S().items.at(-1)).toMatchObject({ kind: "stats", stats: { toolCalls: 2 } });
    S().beginRun("r3", "again");
    S().applyEvent("r3", ev({ type: EventType.RUN_ERROR, message: "boom" }));
    expect(S().items.at(-1)).toMatchObject({ kind: "error", message: "boom", retryText: "again" });
    expect(S().status).toBe("idle");
  });

  it("failRun with a draft keeps it for that error's Retry; restoreDraft gives it back", () => {
    const draft = { text: "", attachments: [{ id: "a1", kind: "text" as const, file: new File(["x"], "n.md") }] };
    S().failRun("r1", "boom", "", draft);
    const err = S().items.at(-1)!;
    expect(err).toMatchObject({ kind: "error", message: "boom" });
    expect(S().draft).toBe(draft);
    expect(S().takeDraft()).toBe(draft);
    expect(S().retryDrafts[err.id]).toBe(draft);
    expect(S().restoreDraft(err.id)).toBe(true);
    expect(S().draft).toBe(draft);
    expect(S().restoreDraft("missing")).toBe(false);
  });

  it("reset clears the draft and the retry drafts", () => {
    const draft = { text: "t", attachments: [] };
    S().failRun("r1", "boom", "t", draft);
    S().reset("demo");
    expect(S().draft).toBeNull();
    expect(S().retryDrafts).toEqual({});
  });

  it("persist partialize stores only engine and model under 'vault-agent-prefs'", () => {
    S().setEngine("codex", "gpt-6.1-sol");
    const opts = useAgentStore.persist.getOptions();
    expect(opts.name).toBe(AGENT_PREFS_KEY);
    expect(AGENT_PREFS_KEY).toBe("vault-agent-prefs");
    expect(opts.partialize!(S())).toEqual({ engine: "codex", model: "gpt-6.1-sol" });
  });

  it("switching engine clears sessionId; switching model on the same engine keeps it", () => {
    S().setEngine("claude", "claude-opus-5-5");
    S().applyEvent("r1", ev({ type: EventType.RUN_FINISHED, result: { sessionId: "sid-claude", stats: { toolCalls: 0, charsRead: 0 }, aborted: false } }));
    expect(S().sessionId).toBe("sid-claude");
    S().setEngine("claude", "claude-sonnet-5-5");
    expect(S().sessionId).toBe("sid-claude");
    expect(S().model).toBe("claude-sonnet-5-5");
    S().setEngine("codex", "gpt-6.1-sol");
    expect(S().sessionId).toBeUndefined();
    expect(S().engine).toBe("codex");
  });
});

describe("agent store — saved sessions", () => {
  const SID = "22222222-2222-4222-8222-222222222222";
  const finish = (runId = "r1", sessionId = SID) =>
    S().applyEvent(runId, ev({ type: EventType.RUN_FINISHED, result: { sessionId, stats: { toolCalls: 0, charsRead: 0 }, aborted: false } }));

  beforeEach(() => {
    localStorage.clear();
    S().setEngine("claude", "claude-opus-5-5");
    S().reset("demo");
    S().beginRun("r1", "hello");
  });

  it("saves the conversation when a run finishes", () => {
    const rev = S().historyRev;
    finish();
    const list = listSessions(localStorage, "demo");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: S().threadId, engine: "claude", model: "claude-opus-5-5", sessionId: SID });
    expect(list[0].items[0]).toMatchObject({ kind: "user", text: "hello" });
    expect(S().historyRev).toBeGreaterThan(rev);
  });

  it("also saves on failRun and finishRun (stop)", () => {
    S().failRun("r1", "boom");
    expect(listSessions(localStorage, "demo")[0].items.at(-1)).toMatchObject({ kind: "error" });
    S().beginRun("r2", "again");
    S().finishRun("r2");
    expect(listSessions(localStorage, "demo")[0].items.filter((i) => i.kind === "user")).toHaveLength(2);
  });

  it("loadSession restores messages, trail, sessionId and the session's engine/model", () => {
    S().applyEvent("r1", ev({ type: EventType.CUSTOM, name: "agent_trail", value: { slug: "a", kind: "read", order: 1 } }));
    finish();
    const id = S().threadId;
    S().setEngine("codex", "gpt-6.1-sol");
    S().reset("demo");
    expect(S().items).toEqual([]);
    S().loadSession(id);
    expect(S()).toMatchObject({ threadId: id, sessionId: SID, engine: "claude", model: "claude-opus-5-5", status: "idle", vault: "demo" });
    expect(S().items[0]).toMatchObject({ kind: "user", text: "hello" });
    expect(S().trail).toEqual([{ slug: "a", kind: "read", order: 1 }]);
  });

  it("continuing a loaded session updates the same saved entry", () => {
    finish();
    const id = S().threadId;
    S().reset("demo");
    S().loadSession(id);
    S().beginRun("r5", "tiếp");
    finish("r5");
    const list = listSessions(localStorage, "demo");
    expect(list).toHaveLength(1);
    expect(list[0].items.filter((i) => i.kind === "user").map((i) => (i.kind === "user" ? i.text : ""))).toEqual(["hello", "tiếp"]);
  });

  it("loadSession clears a pending draft and the retry drafts of the old conversation", () => {
    finish();
    const id = S().threadId;
    S().reset("demo");
    S().beginRun("r7", "other");
    S().failRun("r7", "boom", "other", { text: "other", attachments: [] });
    expect(S().draft).not.toBeNull();
    S().loadSession(id);
    expect(S().draft).toBeNull();
    expect(S().retryDrafts).toEqual({});
  });

  it("the saved error item never carries the draft", () => {
    S().failRun("r1", "boom", "hello", { text: "hello", attachments: [{ id: "a1", kind: "text", file: new File(["secret"], "n.md") }] });
    const saved = listSessions(localStorage, "demo")[0].items.at(-1)!;
    expect(Object.keys(saved).sort()).toEqual(["id", "kind", "message", "retryText"]);
  });

  it("loadSession of an unknown id changes nothing", () => {
    const before = S().items;
    S().loadSession("missing");
    expect(S().items).toBe(before);
  });

  it("deleteSession removes it; deleting the open session starts a fresh one", () => {
    finish();
    const id = S().threadId;
    S().deleteSession(id);
    expect(listSessions(localStorage, "demo")).toEqual([]);
    expect(S().threadId).not.toBe(id);
    expect(S().items).toEqual([]);
  });

  it("renameSession stores a custom title that survives later saves", () => {
    finish();
    const id = S().threadId;
    S().renameSession(id, "Tên của tôi");
    S().beginRun("r6", "next");
    finish("r6");
    expect(listSessions(localStorage, "demo")[0].customTitle).toBe("Tên của tôi");
  });
});
