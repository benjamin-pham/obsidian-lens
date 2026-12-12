import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClaudeAdapter } from "@/lib/agent/adapters/claude";
import { createCodexAdapter } from "@/lib/agent/adapters/codex";
import { ensurePrivateDir, privateDirPlan } from "@/lib/agent/adapters/safe-dir";
import type { AdapterEvent, EngineRunInput } from "@/lib/agent/adapters/types";

let TEST_DIR = "";
beforeAll(() => {
  TEST_DIR = mkdtempSync(path.join(os.tmpdir(), "vault-agent-safedir-test-"));
});
afterAll(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});

function runInput(): EngineRunInput {
  return {
    model: "test-model",
    prompt: "hi",
    images: [],
    systemPrompt: "SYSTEM",
    mcp: { url: "http://127.0.0.1:3000/api/agent/mcp", token: "run-token" },
    binary: "/usr/bin/fake-cli",
    signal: new AbortController().signal,
    cwd: "/unused",
  };
}

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

/** Points os.tmpdir() at a fresh dir, with a 0777 `vault-agent` pre-created in it. */
async function withPlantedTmp<T>(fn: (planted: string) => Promise<T>): Promise<T> {
  const fakeTmp = mkdtempSync(path.join(TEST_DIR, "tmp-"));
  const planted = path.join(fakeTmp, "vault-agent");
  mkdirSync(planted);
  chmodSync(planted, 0o777);
  const prev = process.env.TMPDIR;
  process.env.TMPDIR = fakeTmp;
  try {
    expect(os.tmpdir()).toBe(fakeTmp);
    return await fn(planted);
  } finally {
    if (prev === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = prev;
  }
}

describe("privateDirPlan (state dir, not /tmp)", () => {
  it("uses an absolute XDG_STATE_HOME and prefixes obsidian-lens", () => {
    expect(privateDirPlan(undefined, ["vault-agent", "claude-cwd"], { XDG_STATE_HOME: "/s" })).toEqual({
      base: "/s",
      segments: ["obsidian-lens", "vault-agent", "claude-cwd"],
    });
  });

  it("falls back to ~/.local/state when XDG_STATE_HOME is relative or unset", () => {
    const expected = { base: path.join(os.homedir(), ".local", "state"), segments: ["obsidian-lens", "vault-agent", "codex-home"] };
    expect(privateDirPlan(undefined, ["vault-agent", "codex-home"], { XDG_STATE_HOME: "rel/state" })).toEqual(expected);
    expect(privateDirPlan(undefined, ["vault-agent", "codex-home"], {})).toEqual(expected);
  });

  it("override still only creates the leaf", () => {
    expect(privateDirPlan("/srv/app/x", ["a"], { XDG_STATE_HOME: "/s" })).toEqual({ base: "/srv/app", segments: ["x"] });
  });
});

describe("ensurePrivateDir base creation", () => {
  it("creates a base that does not exist yet", async () => {
    const base = path.join(TEST_DIR, "state-missing", "deep");
    const dir = await ensurePrivateDir({ base, segments: ["obsidian-lens", "vault-agent"] });
    expect(dir).toBe(path.join(base, "obsidian-lens", "vault-agent"));
    expect(statSync(dir).mode & 0o077).toBe(0);
  });
});

describe("adapters ignore a pre-created world-writable <tmpdir>/vault-agent", () => {
  it("claude adapter runs once, no error event", async () => {
    await withPlantedTmp(async (planted) => {
      const state = path.join(TEST_DIR, "state-claude");
      let calls = 0;
      const adapter = createClaudeAdapter({
        env: { XDG_STATE_HOME: state, HOME: TEST_DIR },
        query: () => {
          calls++;
          return (async function* () {})();
        },
      });
      const events = await collect(adapter.run(runInput()));
      expect(calls).toBe(1);
      expect(events.filter((e) => e.type === "error")).toEqual([]);
      expect(statSync(path.join(state, "obsidian-lens", "vault-agent", "claude-cwd")).isDirectory()).toBe(true);
      expect(statSync(planted).mode & 0o777).toBe(0o777);
    });
  });

  it("codex adapter runs once, no error event", async () => {
    await withPlantedTmp(async () => {
      const state = path.join(TEST_DIR, "state-codex");
      let created = 0;
      const adapter = createCodexAdapter({
        env: { XDG_STATE_HOME: state, HOME: TEST_DIR },
        readUserConfig: () => ({
          ok: true,
          config: { providerId: "p", name: "P", baseUrl: "https://llm.example.test/v1", wireApi: "responses", authorization: "Bearer fake" },
        }),
        createCodex: () => {
          created++;
          return {
            startThread: () => ({
              runStreamed: async () => ({ events: (async function* () {})() }),
            }),
            resumeThread: () => {
              throw new Error("unused");
            },
          } as never;
        },
      });
      const events = await collect(adapter.run(runInput()));
      expect(created).toBe(1);
      expect(events.filter((e) => e.type === "error")).toEqual([]);
      expect(statSync(path.join(state, "obsidian-lens", "vault-agent", "codex-home")).isDirectory()).toBe(true);
    });
  });
});
