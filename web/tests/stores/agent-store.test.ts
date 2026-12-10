// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { EventType, type AgUiEvent } from "@/lib/agent/ag-ui";
import { useAgentStore, AGENT_PREFS_KEY } from "@/stores/agent-store";

const ev = (e: Record<string, unknown>) => e as unknown as AgUiEvent;
const S = () => useAgentStore.getState();

beforeEach(() => {
  S().reset("demo");
  S().beginRun("r1", "hello");
});

describe("agent store", () => {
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
