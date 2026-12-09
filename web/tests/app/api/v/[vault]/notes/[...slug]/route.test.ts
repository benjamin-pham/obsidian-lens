import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createNoteGetHandler } from "@/app/api/v/[vault]/notes/[...slug]/route";
import { closeAllVaultServices, getVaultIndex } from "@/lib/obsidian/vault-registry";

function writeNoteFixture(root: string, relPath: string, content: string) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
}

const loaderFor = (root: string) => (vault: string) => getVaultIndex(vault, root);

describe("on-demand note API route", () => {
  let tmpRoot: string;
  let fakeWebDir: string;
  let knowledgeRoot: string;
  let fakeVaultDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-note-route-"));
    fakeWebDir = path.join(tmpRoot, "web");
    knowledgeRoot = path.join(tmpRoot, "knowledge");
    fakeVaultDir = path.join(knowledgeRoot, "demo");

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
    closeAllVaultServices();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("returns 200 with parsed NoteApiResponse for a valid nested Unicode note", async () => {
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    const req = new Request("http://localhost/api/v/demo/notes/Projects/Ghi%20ch%C3%BA");
    const res = await handler(req, {
      params: Promise.resolve({ vault: "demo", slug: ["Projects", "Ghi%20ch%C3%BA"] }),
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
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));

    const missing = await handler(new Request("http://localhost/api/v/demo/notes/nope"), {
      params: Promise.resolve({ vault: "demo", slug: ["nope"] }),
    });
    expect(missing.status).toBe(404);

    const proto = await handler(new Request("http://localhost/api/v/demo/notes/toString"), {
      params: Promise.resolve({ vault: "demo", slug: ["toString"] }),
    });
    expect(proto.status).toBe(404);

    const draft = await handler(
      new Request("http://localhost/api/v/demo/notes/secret-draft"),
      { params: Promise.resolve({ vault: "demo", slug: ["secret-draft"] }) }
    );
    expect(draft.status).toBe(404);
  });

  it("sets the Cache-Control policy: 200 short public TTL, 404 no-store, dev no-store", async () => {
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    const ok = await handler(new Request("http://localhost/api/v/demo/notes/Projects/Ghi"), {
      params: Promise.resolve({ vault: "demo", slug: ["Projects", "Ghi%20ch%C3%BA"] }),
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("public, max-age=30, stale-while-revalidate=30");

    const missing = await handler(new Request("http://localhost/api/v/demo/notes/nope"), {
      params: Promise.resolve({ vault: "demo", slug: ["nope"] }),
    });
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");

    const empty = await handler(new Request("http://localhost/api/v/demo/notes/"), {
      params: Promise.resolve({ vault: "demo", slug: [] }),
    });
    expect(empty.status).toBe(404);
    expect(empty.headers.get("cache-control")).toBe("no-store");

    vi.stubEnv("NODE_ENV", "development");
    const dev = await handler(new Request("http://localhost/api/v/demo/notes/Projects/Ghi"), {
      params: Promise.resolve({ vault: "demo", slug: ["Projects", "Ghi%20ch%C3%BA"] }),
    });
    expect(dev.status).toBe(200);
    expect(dev.headers.get("cache-control")).toBe("no-store");
    vi.unstubAllEnvs();
  });

  it("returns 500 no-store (not an uncaught throw) when the index cannot be built", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createNoteGetHandler(async () => {
      throw new Error("scan failed");
    });
    const res = await handler(new Request("http://localhost/api/v/demo/notes/x"), {
      params: Promise.resolve({ vault: "demo", slug: ["x"] }),
    });
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("renders note links under /v/<vault>/ and NFC-normalises the (decoded) vault param", async () => {
    writeNoteFixture(knowledgeRoot, "Sổ tay/n.md", "Xem [[m]]");
    writeNoteFixture(knowledgeRoot, "Sổ tay/m.md", "hello");
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    const res = await handler(new Request("http://localhost/x"), {
      params: Promise.resolve({ vault: "Sổ tay".normalize("NFD"), slug: ["n"] }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).html).toContain("/v/" + encodeURIComponent("Sổ tay") + "/notes/m");
    writeNoteFixture(fakeVaultDir, "link.md", "Xem [[Projects/Ghi chú]]");
    const demo = await handler(new Request("http://localhost/x"), {
      params: Promise.resolve({ vault: "demo", slug: ["link"] }),
    });
    expect((await demo.json()).html).toContain("/v/demo/notes/");
  });

  it("resolves a vault whose name contains % without decoding it again", async () => {
    writeNoteFixture(knowledgeRoot, "100% notes/n.md", "hello");
    writeNoteFixture(knowledgeRoot, "a%41/n.md", "hello");
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    const get = (vault: string) =>
      handler(new Request("http://localhost/x"), {
        params: Promise.resolve({ vault, slug: ["n"] }),
      });
    expect((await get("100% notes")).status).toBe(200);
    expect((await get("a%41")).status).toBe(200);
    for (const vault of ["100%25%20notes", "aA"]) {
      const res = await get(vault);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Vault not found" });
    }
  });

  it("reports 'Vault not found' for an unknown vault even with an empty slug", async () => {
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    for (const vault of ["nope", "%2E%2E", "%E0%A4%A"]) {
      const res = await handler(new Request("http://localhost/x"), {
        params: Promise.resolve({ vault, slug: [] }),
      });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Vault not found" });
    }
  });

  it("returns 404 JSON 'Vault not found' (no-store, no path) for unknown or unsafe vaults", async () => {
    const handler = createNoteGetHandler(loaderFor(knowledgeRoot));
    for (const vault of ["nope", "%2E%2E", "..", "a%2Fb", "%E0%A4%A", ".obsidian", ""]) {
      const res = await handler(new Request("http://localhost/x"), {
        params: Promise.resolve({ vault, slug: ["Projects", "Ghi chú"] }),
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: "Vault not found" });
      expect(text).not.toContain(tmpRoot);
    }
  });
});
