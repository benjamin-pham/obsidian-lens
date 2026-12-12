import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mcpBaseUrl } from "@/lib/agent/config";
import { __resetMcpOwnershipForTest, ensureMcpOwnership } from "@/lib/agent/mcp-ownership";
import { createMcpGetHandler, createMcpPostHandler } from "@/app/api/agent/mcp/route";
import { mcpHostAllowed } from "@/lib/agent/request-guards";
import { RunRegistry } from "@/lib/agent/run-bus";

describe("mcpBaseUrl", () => {
  it.each([
    [{}, "http://127.0.0.1:3000"],
    [{ HOSTNAME: "0.0.0.0", PORT: "4000" }, "http://127.0.0.1:4000"],
    [{ HOSTNAME: "::" }, "http://127.0.0.1:3000"],
    [{ HOSTNAME: "[::]" }, "http://127.0.0.1:3000"],
    [{ HOSTNAME: "::1" }, "http://[::1]:3000"],
    [{ HOSTNAME: "10.1.2.3" }, "http://10.1.2.3:3000"],
    [{ AGENT_MCP_BASE_URL: "http://x:1", HOSTNAME: "10.1.2.3" }, "http://x:1"],
  ])("%j => %s", (env, want) => {
    expect(mcpBaseUrl(env as NodeJS.ProcessEnv)).toBe(want);
  });
});

const prev = { flag: process.env.AGENT_ENABLED, hosts: process.env.AGENT_ALLOWED_HOSTS, name: process.env.HOSTNAME, port: process.env.PORT, base: process.env.AGENT_MCP_BASE_URL };
beforeEach(() => {
  process.env.AGENT_ENABLED = "1";
  __resetMcpOwnershipForTest();
});
afterEach(() => {
  for (const [k, v] of [["AGENT_ENABLED", prev.flag], ["AGENT_ALLOWED_HOSTS", prev.hosts], ["HOSTNAME", prev.name], ["PORT", prev.port], ["AGENT_MCP_BASE_URL", prev.base]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const get = createMcpGetHandler({ registry: new RunRegistry() });

describe("ensureMcpOwnership", () => {
  it("accepts the real GET handler, sends no bearer, and re-probes on every call", async () => {
    let calls = 0;
    const f = (async (url: string, init?: RequestInit) => {
      calls++;
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      return get(new Request(url, { headers: { host: "127.0.0.1:3000" } }));
    }) as unknown as typeof fetch;
    expect(await ensureMcpOwnership({ fetch: f })).toEqual({ ok: true });
    expect(await ensureMcpOwnership({ fetch: f })).toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("does not trust an earlier success when the callback answers wrongly later", async () => {
    let impostor = false;
    const f = (async (url: string) => {
      if (impostor) return new Response(JSON.stringify({ proof: "00" }), { status: 200 });
      return get(new Request(url, { headers: { host: "127.0.0.1:3000" } }));
    }) as unknown as typeof fetch;
    expect(await ensureMcpOwnership({ fetch: f })).toEqual({ ok: true });
    impostor = true;
    expect((await ensureMcpOwnership({ fetch: f })).ok).toBe(false);
  });

  it("rejects a wrong proof, caches the failure for 60 s, then retries", async () => {
    let calls = 0;
    let t = 1_000;
    const f = (async () => {
      calls++;
      return new Response(JSON.stringify({ proof: "00" }), { status: 200 });
    }) as unknown as typeof fetch;
    const deps = { fetch: f, now: () => t };
    expect((await ensureMcpOwnership(deps)).ok).toBe(false);
    t += 59_000;
    expect((await ensureMcpOwnership(deps)).ok).toBe(false);
    expect(calls).toBe(1);
    t += 2_000;
    expect((await ensureMcpOwnership(deps)).ok).toBe(false);
    expect(calls).toBe(2);
  });

  it("fails when fetch rejects", async () => {
    const f = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect((await ensureMcpOwnership({ fetch: f })).ok).toBe(false);
  });
});

describe("GET probe route", () => {
  const url = (q: string) => `http://127.0.0.1:3000/api/agent/mcp${q}`;
  const h = { host: "127.0.0.1:3000" };
  it("400 on a malformed nonce", async () => {
    expect((await get(new Request(url("?probe=zz"), { headers: h }))).status).toBe(400);
  });
  it("403 on a foreign Host", async () => {
    const r = await get(new Request(url("?probe=" + "a".repeat(32)), { headers: { host: "evil.example" } }));
    expect(r.status).toBe(403);
  });
  it("405 behaviour of a non-probe GET is unchanged (401 without bearer)", async () => {
    expect((await get(new Request(url(""), { headers: h }))).status).toBe(401);
  });
});

describe("mcpHostAllowed", () => {
  const withHost = (host: string) => new Request("http://x/api/agent/mcp", { headers: { host } });
  it("accepts the callback host even when AGENT_ALLOWED_HOSTS names only the public domain", () => {
    const env = { AGENT_ALLOWED_HOSTS: "vault.example.com", HOSTNAME: "10.1.2.3", PORT: "4000" } as unknown as NodeJS.ProcessEnv;
    expect(mcpHostAllowed(withHost("10.1.2.3:4000"), env)).toBe(true);
    expect(mcpHostAllowed(withHost("vault.example.com"), env)).toBe(true);
    expect(mcpHostAllowed(withHost("evil.example"), env)).toBe(false);
    expect(mcpHostAllowed(withHost("10.1.2.3:9999"), env)).toBe(false);
  });

  it("POST route: callback host is not 403, evil host is", async () => {
    process.env.AGENT_ALLOWED_HOSTS = "vault.example.com";
    delete process.env.HOSTNAME;
    delete process.env.PORT;
    delete process.env.AGENT_MCP_BASE_URL;
    const post = createMcpPostHandler({ registry: new RunRegistry(), load: async () => { throw new Error("no"); } });
    const mk = (host: string) =>
      new Request("http://x/api/agent/mcp", { method: "POST", headers: { host, "content-type": "application/json" }, body: "{}" });
    expect((await post(mk("127.0.0.1:3000"))).status).toBe(401);
    expect((await post(mk("evil.example"))).status).toBe(403);
  });
});
