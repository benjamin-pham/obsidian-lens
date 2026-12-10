import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { VaultNotFoundError } from "@/lib/obsidian/vault-registry";
import { createRenderPostHandler } from "@/app/api/v/[vault]/agent/render/route";

let tmp: string;
let index: VaultIndex;
const prevFlag = process.env.AGENT_ENABLED;

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-render-route-"));
  fs.writeFileSync(path.join(tmp, "Ghi chú mới.md"), "# Ghi chú mới\nnội dung\n");
  fs.writeFileSync(path.join(tmp, "B.md"), "![[B]]\n");
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  if (prevFlag === undefined) delete process.env.AGENT_ENABLED;
  else process.env.AGENT_ENABLED = prevFlag;
});
beforeEach(() => {
  process.env.AGENT_ENABLED = "1";
});

const load = async (vault: string) => {
  if (vault !== "t") throw new VaultNotFoundError();
  return index;
};
const handler = createRenderPostHandler({ load });
const ctx = (vault = "t") => ({ params: Promise.resolve({ vault }) });

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1:3000/api/v/t/agent/render", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function call(req: Request, vault = "t") {
  const res = await handler(req, ctx(vault));
  return { res, body: (await res.json()) as { html?: string; error?: string } };
}

describe("POST /api/v/<vault>/agent/render", () => {
  it("404 when the agent is disabled", async () => {
    delete process.env.AGENT_ENABLED;
    const { res, body } = await call(post({ markdown: "x" }));
    expect(res.status).toBe(404);
    expect(body).toEqual({ error: "Not found" });
  });

  it("404 for an unknown vault", async () => {
    const { res } = await call(post({ markdown: "x" }), "nope");
    expect(res.status).toBe(404);
  });

  it("rejects bad requests with the run route's codes", async () => {
    expect((await call(post({ markdown: "x" }, { "content-type": "text/plain" }))).res.status).toBe(415);
    expect((await call(post({ markdown: "x" }, { origin: "https://evil.test" }))).res.status).toBe(403);
    expect((await call(post({ markdown: "x".repeat(65_537) }))).res.status).toBe(413);
    expect((await call(post("{"))).res.status).toBe(400);
    expect((await call(post({ markdown: 1 }))).res.status).toBe(400);
  });

  it("renders wiki-links to the note URL, uncached", async () => {
    const { res, body } = await call(post({ markdown: "Xem [[Ghi chú mới]]" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.html).toContain('href="/v/t/notes/Ghi%20ch%C3%BA%20m%E1%BB%9Bi"');
  });

  it("filters remote images out of the answer", async () => {
    const { body } = await call(post({ markdown: "![x](https://evil.test/a.png)" }));
    expect(body.html).not.toContain("<img");
    expect(body.html).toMatch(/<a href="https:\/\/evil\.test\/a\.png"/);
  });

  it("renders a half-finished answer", async () => {
    const { res, body } = await call(post({ markdown: "```ts\nconst a = 1\n| a | b |\n|---" }));
    expect(res.status).toBe(200);
    expect(body.html?.length).toBeGreaterThan(0);
  });

  it("terminates a self-embed", async () => {
    const { res } = await call(post({ markdown: "![[B]]" }));
    expect(res.status).toBe(200);
  });
});
