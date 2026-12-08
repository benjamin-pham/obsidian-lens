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
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "brainspace-search-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    fakeVaultDir = path.join(tmpRoot, "brainspace");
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

  it("returns empty results for empty query", async () => {
    const handler = createSearchGetHandler(fakeVaultDir);
    const res = await handler(new Request("http://localhost/api/search?q="));
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.totalNotes).toBe(0);
    expect(json.results).toEqual([]);
  });
});
