import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSearchGetHandler } from "@/app/api/v/[vault]/search/route";
import { closeAllVaultServices, getVaultIndex } from "@/lib/obsidian/vault-registry";

function writeNote(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

const loaderFor = (root: string) => (vault: string) => getVaultIndex(vault, root);
const ctx = (vault: string) => ({ params: Promise.resolve({ vault }) });

describe("GET /api/v/[vault]/search", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let knowledgeRoot: string;
  let fakeVaultDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-search-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    knowledgeRoot = path.join(tmpRoot, "knowledge");
    fakeVaultDir = path.join(knowledgeRoot, "demo");
    fs.mkdirSync(fakeWebDir, { recursive: true });
    fs.mkdirSync(fakeVaultDir, { recursive: true });

    writeNote(
      fakeVaultDir,
      "guide.md",
      "---\ntitle: Obsidian Guide\ntags: [docs]\n---\nLearn Obsidian search."
    );
    writeNote(
      fakeVaultDir,
      "draft-secret.md",
      "---\ndraft: true\ntitle: Draft\n---\nObsidian secret draft"
    );

    vi.spyOn(process, "cwd").mockReturnValue(fakeWebDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeAllVaultServices();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("returns matching published notes and excludes draft: true notes", async () => {
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const res = await handler(new Request("http://localhost/api/v/demo/search?q=Obsidian"), ctx("demo"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totalNotes).toBe(1);
    expect(json.results[0].slug).toBe("guide");
  });

  it("resolves a vault whose name contains % without decoding it again", async () => {
    writeNote(path.join(knowledgeRoot, "100% notes"), "p.md", "Percent vault note");
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const res = await handler(
      new Request("http://localhost/api/v/100%25%20notes/search?q=Percent"),
      ctx("100% notes")
    );
    expect(res.status).toBe(200);
    expect((await res.json()).results[0].slug).toBe("p");
    const encoded = await handler(new Request("http://localhost/x?q=Percent"), ctx("100%25%20notes"));
    expect(encoded.status).toBe(404);
  });

  it("truncates an over-long query to 256 characters", async () => {
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const res = await handler(
      new Request(`http://localhost/api/v/demo/search?q=${"a".repeat(10000)}`),
      ctx("demo")
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.query).toHaveLength(256);
  });

  it("returns empty results for empty query", async () => {
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const res = await handler(new Request("http://localhost/api/v/demo/search?q="), ctx("demo"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totalNotes).toBe(0);
    expect(json.results).toEqual([]);
  });

  it("sets the Cache-Control policy: empty query and hits are public max-age=15, dev is no-store", async () => {
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const empty = await handler(new Request("http://localhost/api/v/demo/search?q="), ctx("demo"));
    expect(empty.headers.get("cache-control")).toBe("public, max-age=15");
    const hit = await handler(new Request("http://localhost/api/v/demo/search?q=Obsidian"), ctx("demo"));
    expect(hit.headers.get("cache-control")).toBe("public, max-age=15");

    vi.stubEnv("NODE_ENV", "development");
    const dev = await handler(new Request("http://localhost/api/v/demo/search?q=Obsidian"), ctx("demo"));
    expect(dev.headers.get("cache-control")).toBe("no-store");
    vi.unstubAllEnvs();
  });

  it("returns 500 no-store (not an uncaught throw) when the index cannot be built", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createSearchGetHandler(async () => {
      throw new Error("scan failed");
    });
    const res = await handler(new Request("http://localhost/api/v/demo/search?q=Obsidian"), ctx("demo"));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("searches only the requested vault", async () => {
    writeNote(knowledgeRoot, "a/only-a.md", "# A\nzebra in a");
    writeNote(knowledgeRoot, "b/only-b.md", "# B\nzebra in b");
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    const resA = await handler(new Request("http://localhost/api/v/a/search?q=zebra"), ctx("a"));
    expect((await resA.json()).results.map((r: { slug: string }) => r.slug)).toEqual(["only-a"]);
    const resB = await handler(new Request("http://localhost/api/v/b/search?q=zebra"), ctx("b"));
    expect((await resB.json()).results.map((r: { slug: string }) => r.slug)).toEqual(["only-b"]);
  });

  it("returns 404 JSON 'Vault not found' (no-store, no path) for unknown or unsafe vaults", async () => {
    const handler = createSearchGetHandler(loaderFor(knowledgeRoot));
    for (const vault of ["nope", "%2E%2E", "..", "a%2Fb", "%E0%A4%A", ".obsidian"]) {
      for (const q of ["Obsidian", "", "%20%20"]) {
        const res = await handler(new Request(`http://localhost/x?q=${q}`), ctx(vault));
        expect(res.status).toBe(404);
        expect(res.headers.get("cache-control")).toBe("no-store");
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({ error: "Vault not found" });
        expect(text).not.toContain(tmpRoot);
      }
    }
  });
});
