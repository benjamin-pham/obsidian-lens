import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSearchGetHandler } from "@/app/api/search/route";

function writeNote(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

describe("GET /api/search", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let fakeVaultDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-search-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    fakeVaultDir = path.join(tmpRoot, "knowledge");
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
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("returns matching published notes and excludes draft: true notes", async () => {
    const handler = createSearchGetHandler(fakeVaultDir);
    const res = await handler(new Request("http://localhost/api/search?q=Obsidian"));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totalNotes).toBe(1);
    expect(json.results[0].slug).toBe("guide");
  });

  it("truncates an over-long query to 256 characters", async () => {
    const handler = createSearchGetHandler(fakeVaultDir);
    const res = await handler(
      new Request(`http://localhost/api/search?q=${"a".repeat(10000)}`)
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.query).toHaveLength(256);
  });

  it("returns empty results for empty query", async () => {
    const handler = createSearchGetHandler(fakeVaultDir);
    const res = await handler(new Request("http://localhost/api/search?q="));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totalNotes).toBe(0);
    expect(json.results).toEqual([]);
  });

  it("sets the Cache-Control policy: empty query and hits are public max-age=15, dev is no-store", async () => {
    const handler = createSearchGetHandler(fakeVaultDir);
    const empty = await handler(new Request("http://localhost/api/search?q="));
    expect(empty.headers.get("cache-control")).toBe("public, max-age=15");
    const hit = await handler(new Request("http://localhost/api/search?q=Obsidian"));
    expect(hit.headers.get("cache-control")).toBe("public, max-age=15");

    vi.stubEnv("NODE_ENV", "development");
    const dev = await handler(new Request("http://localhost/api/search?q=Obsidian"));
    expect(dev.headers.get("cache-control")).toBe("no-store");
    vi.unstubAllEnvs();
  });

  it("returns 500 no-store (not an uncaught throw) when the index cannot be built", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notADir = path.join(tmpRoot, "plain-file");
    fs.writeFileSync(notADir, "x");
    const handler = createSearchGetHandler(notADir);
    const res = await handler(new Request("http://localhost/api/search?q=Obsidian"));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
