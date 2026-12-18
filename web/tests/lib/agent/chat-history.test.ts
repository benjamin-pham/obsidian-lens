import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_SESSIONS_PER_VAULT,
  MAX_TITLE_CHARS,
  MAX_TOOL_RESULT_CHARS,
  SESSIONS_KEY,
  deleteSession,
  getSession,
  listSessions,
  renameSession,
  saveSession,
  sessionTitle,
  type HistoryStorage,
  type SavedSession,
} from "@/lib/agent/chat-history";

class MemStorage implements HistoryStorage {
  data = new Map<string, string>();
  /** When set, setItem throws for values longer than this many chars. */
  quota = Infinity;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.quota) {
      const err = new Error("QuotaExceededError");
      err.name = "QuotaExceededError";
      throw err;
    }
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

function session(over: Partial<SavedSession> = {}): SavedSession {
  return {
    id: "s1",
    vault: "demo",
    createdAt: 1000,
    updatedAt: 1000,
    engine: "claude",
    model: "claude-opus-5-5",
    sessionId: "11111111-1111-4111-8111-111111111111",
    items: [{ kind: "user", id: "u1", text: "Câu hỏi đầu tiên", createdAt: 1000 }],
    trail: [],
    ...over,
  };
}

let store: MemStorage;
beforeEach(() => {
  store = new MemStorage();
});

describe("chat history", () => {
  it("saves a session and reads it back for its vault", () => {
    saveSession(store, session());
    const got = getSession(store, "s1");
    expect(got).toMatchObject({ id: "s1", vault: "demo", engine: "claude", sessionId: "11111111-1111-4111-8111-111111111111" });
    expect(store.getItem(SESSIONS_KEY)).toBeTruthy();
  });

  it("lists only sessions of the given vault, newest updatedAt first", () => {
    saveSession(store, session({ id: "a", updatedAt: 1 }));
    saveSession(store, session({ id: "b", updatedAt: 3 }));
    saveSession(store, session({ id: "c", updatedAt: 2, vault: "other" }));
    expect(listSessions(store, "demo").map((s) => s.id)).toEqual(["b", "a"]);
    expect(listSessions(store, "other").map((s) => s.id)).toEqual(["c"]);
  });

  it("saving an existing id replaces it instead of duplicating", () => {
    saveSession(store, session({ updatedAt: 1 }));
    saveSession(store, session({ updatedAt: 2, model: "claude-sonnet-5-5" }));
    const list = listSessions(store, "demo");
    expect(list).toHaveLength(1);
    expect(list[0].model).toBe("claude-sonnet-5-5");
  });

  it("does not save a session without a user message", () => {
    saveSession(store, session({ items: [] }));
    expect(listSessions(store, "demo")).toEqual([]);
  });

  it(`keeps at most ${MAX_SESSIONS_PER_VAULT} sessions per vault, dropping the oldest`, () => {
    for (let i = 0; i < MAX_SESSIONS_PER_VAULT + 2; i += 1) {
      saveSession(store, session({ id: `s${i}`, updatedAt: i }));
    }
    saveSession(store, session({ id: "x", vault: "other" }));
    const ids = listSessions(store, "demo").map((s) => s.id);
    expect(ids).toHaveLength(MAX_SESSIONS_PER_VAULT);
    expect(ids).not.toContain("s0");
    expect(ids).not.toContain("s1");
    expect(listSessions(store, "other")).toHaveLength(1);
  });

  it("truncates long tool results and marks unfinished assistant items done", () => {
    saveSession(
      store,
      session({
        items: [
          { kind: "user", id: "u1", text: "q", createdAt: 1 },
          { kind: "tool", id: "t1", name: "read_section", args: "{}", result: "x".repeat(MAX_TOOL_RESULT_CHARS + 500) },
          { kind: "assistant", id: "a1", text: "dở", done: false },
        ],
      }),
    );
    const items = getSession(store, "s1")!.items;
    const tool = items[1];
    expect(tool.kind === "tool" && tool.result!.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS + 1);
    expect(items[2]).toMatchObject({ kind: "assistant", done: true });
  });

  it("ignores corrupt storage and drops malformed sessions", () => {
    store.setItem(SESSIONS_KEY, "{not json");
    expect(listSessions(store, "demo")).toEqual([]);
    store.setItem(
      SESSIONS_KEY,
      JSON.stringify([session({ id: "ok" }), { id: 5 }, null, { ...session({ id: "bad" }), items: "nope" }]),
    );
    expect(listSessions(store, "demo").map((s) => s.id)).toEqual(["ok"]);
  });

  it("drops malformed items inside an otherwise valid session", () => {
    store.setItem(
      SESSIONS_KEY,
      JSON.stringify([{ ...session(), items: [session().items[0], { kind: "weird", id: "w" }, 7] }]),
    );
    expect(getSession(store, "s1")!.items).toHaveLength(1);
  });

  it("on quota errors evicts the oldest other sessions and retries", () => {
    saveSession(store, session({ id: "old", updatedAt: 1, items: [{ kind: "user", id: "u", text: "o".repeat(400), createdAt: 1 }] }));
    store.quota = 600;
    saveSession(store, session({ id: "new", updatedAt: 2 }));
    expect(listSessions(store, "demo").map((s) => s.id)).toEqual(["new"]);
  });

  it("gives up silently when even the session alone does not fit", () => {
    store.quota = 10;
    expect(() => saveSession(store, session())).not.toThrow();
    expect(listSessions(store, "demo")).toEqual([]);
  });

  it("deleteSession removes only that session", () => {
    saveSession(store, session({ id: "a" }));
    saveSession(store, session({ id: "b" }));
    deleteSession(store, "a");
    expect(listSessions(store, "demo").map((s) => s.id)).toEqual(["b"]);
  });

  it("title defaults to the first question, cut to the title limit", () => {
    const long = "a".repeat(MAX_TITLE_CHARS + 20);
    expect(sessionTitle(session({ items: [{ kind: "user", id: "u", text: `  ${long}  `, createdAt: 1 }] })).length).toBeLessThanOrEqual(MAX_TITLE_CHARS + 1);
    expect(sessionTitle(session())).toBe("Câu hỏi đầu tiên");
  });

  it("renameSession sets a trimmed custom title; empty restores the default", () => {
    saveSession(store, session());
    renameSession(store, "s1", "  Tên mới  ");
    expect(sessionTitle(getSession(store, "s1")!)).toBe("Tên mới");
    renameSession(store, "s1", "x".repeat(MAX_TITLE_CHARS + 10));
    expect(getSession(store, "s1")!.customTitle).toHaveLength(MAX_TITLE_CHARS);
    renameSession(store, "s1", "   ");
    expect(getSession(store, "s1")!.customTitle).toBeUndefined();
    expect(sessionTitle(getSession(store, "s1")!)).toBe("Câu hỏi đầu tiên");
  });

  it("renaming does not change updatedAt (order stays)", () => {
    saveSession(store, session({ id: "a", updatedAt: 1 }));
    saveSession(store, session({ id: "b", updatedAt: 2 }));
    renameSession(store, "a", "Đổi");
    expect(listSessions(store, "demo").map((s) => s.id)).toEqual(["b", "a"]);
  });

  it("round-trips attachment metadata on user items", () => {
    const attachments = [
      { name: "a.md", kind: "text" as const, size: 12 },
      { name: "p.png", kind: "image" as const, size: 3400 },
    ];
    saveSession(store, session({ items: [{ kind: "user", id: "u1", text: "hi", createdAt: 1, attachments }] }));
    const item = getSession(store, "s1")!.items[0];
    expect(item.kind === "user" && item.attachments).toEqual(attachments);
  });

  it("strips malformed attachments and extra keys without dropping the message", () => {
    const raw = session({
      items: [
        {
          kind: "user",
          id: "u1",
          text: "hi",
          createdAt: 1,
          attachments: [
            { name: "ok.md", kind: "text", size: 5, data: "SECRET" },
            { name: "nosize.md", kind: "text" },
            { name: "neg.md", kind: "text", size: -1 },
            { name: "inf.md", kind: "text", size: null },
            { name: "bad.md", kind: "video", size: 1 },
            { name: 5, kind: "text", size: 1 },
            "junk",
          ],
        },
        { kind: "user", id: "u2", text: "none", createdAt: 2, attachments: [{ name: "x" }, 7] },
      ] as unknown as SavedSession["items"],
    });
    store.setItem(SESSIONS_KEY, JSON.stringify([raw]));
    const items = getSession(store, "s1")!.items;
    expect(items).toHaveLength(2);
    expect(items[0].kind === "user" && items[0].attachments).toEqual([{ name: "ok.md", kind: "text", size: 5 }]);
    expect("attachments" in items[1]).toBe(false);
  });

  it("preserves engine: 'gemini' when saving and reading back a session", () => {
    saveSession(store, session({ engine: "gemini", model: "gemini-2.5-pro" }));
    const got = getSession(store, "s1");
    expect(got).toMatchObject({ id: "s1", engine: "gemini", model: "gemini-2.5-pro" });
  });
});
