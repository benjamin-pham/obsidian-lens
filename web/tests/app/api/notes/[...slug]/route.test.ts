import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNoteGetHandler } from "@/app/api/notes/[...slug]/route";

function writeNoteFixture(root: string, relPath: string, content: string) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
}

describe("on-demand note API route", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let fakeVaultDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-note-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    fakeVaultDir = path.join(tmpRoot, "knowledge");

    fs.mkdirSync(fakeWebDir, { recursive: true });
    fs.mkdirSync(fakeVaultDir, { recursive: true });

    writeNoteFixture(
      fakeVaultDir,
      "Projects/Ghi chú.md",
      [
        "---",
        "title: Ghi chú dự án",
        "tags: [project]",
        "description: Tổng quan",
        "---",
        "",
        "## Mục tiêu",
        "Nội dung ==quan trọng== với #inline-tag.",
      ].join("\n")
    );
    writeNoteFixture(
      fakeVaultDir,
      "secret-draft.md",
      "---\ndraft: true\ntitle: Draft\n---\nSecret"
    );

    vi.spyOn(process, "cwd").mockReturnValue(fakeWebDir);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("returns 200 with parsed NoteApiResponse for a valid nested Unicode note", async () => {
    const handler = createNoteGetHandler(fakeVaultDir);
    const req = new Request("http://localhost/api/notes/Projects/Ghi%20ch%C3%BA");
    const res = await handler(req, {
      params: Promise.resolve({ slug: ["Projects", "Ghi%20ch%C3%BA"] }),
    });

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.slug).toBe("Projects/Ghi chú");
    expect(json.filePath).toBe("Projects/Ghi chú.md");
    expect(json.title).toBe("Ghi chú dự án");
    expect(json.description).toBe("Tổng quan");
    expect(json.frontmatter.title).toBe("Ghi chú dự án");
    expect(json.wordCount).toBeGreaterThan(0);
    expect(json.charCount).toBeGreaterThan(0);
    expect(json.tags).toEqual(["project", "inline-tag"]);
    expect(json.html).toContain('<mark class="obsidian-highlight">quan trọng</mark>');
    expect(json.headings).toEqual([{ id: "mục-tiêu", text: "Mục tiêu", level: 2 }]);
    expect(Array.isArray(json.backlinks)).toBe(true);
  });

  it("returns 404 for unknown slug, prototype property slug, and draft: true notes", async () => {
    const handler = createNoteGetHandler(fakeVaultDir);

    const missing = await handler(new Request("http://localhost/api/notes/nope"), {
      params: Promise.resolve({ slug: ["nope"] }),
    });
    expect(missing.status).toBe(404);

    const proto = await handler(new Request("http://localhost/api/notes/toString"), {
      params: Promise.resolve({ slug: ["toString"] }),
    });
    expect(proto.status).toBe(404);

    const draft = await handler(
      new Request("http://localhost/api/notes/secret-draft"),
      { params: Promise.resolve({ slug: ["secret-draft"] }) }
    );
    expect(draft.status).toBe(404);
  });

  it("sets the Cache-Control policy: 200 short public TTL, 404 no-store, dev no-store", async () => {
    const handler = createNoteGetHandler(fakeVaultDir);
    const ok = await handler(new Request("http://localhost/api/notes/Projects/Ghi"), {
      params: Promise.resolve({ slug: ["Projects", "Ghi%20ch%C3%BA"] }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("public, max-age=30, stale-while-revalidate=30");

    const missing = await handler(new Request("http://localhost/api/notes/nope"), {
      params: Promise.resolve({ slug: ["nope"] }),
    });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");

    const empty = await handler(new Request("http://localhost/api/notes/"), {
      params: Promise.resolve({ slug: [] }),
    });
    expect(empty.status).toBe(404);
    expect(empty.headers.get("cache-control")).toBe("no-store");

    vi.stubEnv("NODE_ENV", "development");
    const dev = await handler(new Request("http://localhost/api/notes/Projects/Ghi"), {
      params: Promise.resolve({ slug: ["Projects", "Ghi%20ch%C3%BA"] }),
    });
    expect(dev.status).toBe(200);
    expect(dev.headers.get("cache-control")).toBe("no-store");
    vi.unstubAllEnvs();
  });

  it("returns 500 no-store (not an uncaught throw) when the index cannot be built", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notADir = path.join(tmpRoot, "plain-file");
    fs.writeFileSync(notADir, "x");
    const handler = createNoteGetHandler(notADir);
    const res = await handler(new Request("http://localhost/api/notes/x"), {
      params: Promise.resolve({ slug: ["x"] }),
    });
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
