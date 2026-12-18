import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const connection = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("next/server", () => ({ connection }));

import { createEnginesHandler } from "@/app/api/agent/engines/route";

const prev = process.env.AGENT_ENABLED;
const handler = createEnginesHandler({
  which: (b) => `/usr/bin/${b}`,
  env: {},
  version: (b) => (b.endsWith("codex") ? "0.164.0" : b.endsWith("agy") ? "1.6.0" : "2.1.319"),
});

beforeEach(() => {
  connection.mockClear();
  process.env.AGENT_ENABLED = "1";
});
afterEach(() => {
  if (prev === undefined) delete process.env.AGENT_ENABLED;
  else process.env.AGENT_ENABLED = prev;
});

describe("GET /api/agent/engines", () => {
  it("opts into dynamic rendering via connection() even when disabled", async () => {
    delete process.env.AGENT_ENABLED;
    await handler();
    expect(connection).toHaveBeenCalledTimes(1);
  });
  it("404 when disabled", async () => {
    delete process.env.AGENT_ENABLED;
    const res = await handler();
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("returns engines when enabled, no-store", async () => {
    const res = await handler();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.engines.map((e: { id: string }) => e.id)).toEqual(["claude", "codex", "gemini"]);
    expect(body.engines.find((e: { id: string }) => e.id === "gemini")?.supportsImages).toBe(false);
    for (const e of body.engines) expect(e).not.toHaveProperty("binary");
  });
});
