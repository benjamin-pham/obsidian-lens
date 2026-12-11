import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { compareVaultPaths, parseVaultEntry, type VaultEntry } from "@/lib/obsidian/vault-entry";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { parseCanvasFile } from "@/lib/obsidian/canvas";
import { writeRichVault } from "./fixtures/rich-vault";
import { snapshotForGolden } from "./fixtures/golden-snapshot";

const GOLDEN_PATH = path.join(__dirname, "__golden__", "rich-vault.json");

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join("/").normalize("NFC"));
  }
  return out;
}

function entriesOf(files: Record<string, string>): VaultEntry[] {
  return Object.entries(files)
    .map(([rel, content]) => parseVaultEntry(rel, content))
    .filter((e): e is VaultEntry => e !== null);
}

describe("assembleVaultIndex", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-assemble-"));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("tree nodes carry vault-relative path", () => {
    const index = assembleVaultIndex(entriesOf({
      "01 Projects/Plan.md": "# Plan",
      "Home.canvas": '{"nodes":[],"edges":[]}',
    }));
    const folder = index.tree.find((node) => node.type === "folder");
    expect(folder?.path).toBe("01 Projects");
    expect(folder?.children?.[0].path).toBe("01 Projects/Plan.md");
    expect(index.tree.find((node) => node.kind === "canvas")?.path).toBe("Home.canvas");
  });

  it("subfolder index note has no file node and folder keeps its path", () => {
    const index = assembleVaultIndex(entriesOf({ "Area/index.md": "# Area" }));
    expect(index.tree).toHaveLength(1);
    expect(index.tree[0]).toMatchObject({ type: "folder", path: "Area", children: [] });
    expect(index.notesBySlug["Area"].filePath).toBe("Area/index.md");
  });

  it("matches the full golden for entries parsed from the fixture", () => {
    writeRichVault(tmpDir);
    const entries: VaultEntry[] = [];
    for (const rel of walk(tmpDir)) {
      const isText = /\.(md|canvas)$/i.test(rel);
      const e = parseVaultEntry(rel, isText ? fs.readFileSync(path.join(tmpDir, rel), "utf8") : null);
      if (e) entries.push(e);
    }
    const index = assembleVaultIndex(entries.reverse(), null, "golden");
    expect(snapshotForGolden(index)).toEqual(JSON.parse(fs.readFileSync(GOLDEN_PATH, "utf8")));
  });

  it("on collision a non-index file beats a folder index, regardless of input order", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = { "foo.md": "# A", "foo/index.md": "# B" };
    const fwd = assembleVaultIndex(entriesOf(files));
    expect(fwd.notesBySlug["foo"].filePath).toBe("foo.md");
    expect(Object.keys(fwd.notesBySlug)).toEqual(["foo"]);
    expect(warn).toHaveBeenCalledTimes(1);
    const rev = assembleVaultIndex(entriesOf(files).reverse());
    expect(rev.notesBySlug["foo"].filePath).toBe("foo.md");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("two non-index notes with the same slug: first in compareVaultPaths order wins", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = { "a.MD": "# upper", "a.md": "# lower" };
    const expected = ["a.MD", "a.md"].sort(compareVaultPaths)[0];
    for (const entries of [entriesOf(files), entriesOf(files).reverse()]) {
      const index = assembleVaultIndex(entries);
      expect(Object.keys(index.notesBySlug)).toEqual(["a"]);
      expect(index.notesBySlug["a"].filePath).toBe(expected);
    }
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("two index notes with the same slug: first in compareVaultPaths order wins", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const files = { "d/index.md": "# i", "d/Index.md": "# I" };
    const expected = ["d/index.md", "d/Index.md"].sort(compareVaultPaths)[0];
    const index = assembleVaultIndex(entriesOf(files).reverse());
    expect(index.notesBySlug["d"].filePath).toBe(expected);
  });

  it("duplicate canvases keep one and warn", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const index = assembleVaultIndex([
      parseVaultEntry("c.canvas", '{"nodes":[]}')!,
      parseVaultEntry("c.canvas", '{"nodes":[1]}')!,
    ]);
    expect(Object.keys(index.canvasesBySlug)).toEqual(["c.canvas"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("treats __proto__.md as a normal entry in null-prototype records", () => {
    const index = assembleVaultIndex(entriesOf({ "__proto__.md": "hello", "a.md": "[[__proto__]]" }));
    expect(Object.getPrototypeOf(index.notesBySlug)).toBeNull();
    expect(Object.getPrototypeOf(index.canvasesBySlug)).toBeNull();
    expect(Object.getPrototypeOf(index.backlinksBySlug)).toBeNull();
    expect(Object.getPrototypeOf(index.outgoingLinksBySlug)).toBeNull();
    expect(Object.getPrototypeOf(index.assetsByName)).toBeNull();
    expect(Object.hasOwn(index.notesBySlug, "__proto__")).toBe(true);
    expect(index.backlinksBySlug["__proto__"]).toHaveLength(1);
  });

  it("reuses the same note object for the same NoteEntry across calls", () => {
    const [a, b] = entriesOf({ "a.md": "# A", "b.md": "# B" });
    const first = assembleVaultIndex([a, b]);
    const [b2] = entriesOf({ "b.md": "# B changed" });
    const second = assembleVaultIndex([a, b2]);
    expect(second.notesBySlug["a"]).toBe(first.notesBySlug["a"]);
    expect(second.notesBySlug["b"]).not.toBe(first.notesBySlug["b"]);
    expect(second.notesBySlug["b"].rawContent).toContain("changed");
  });
});

describe("buildVaultIndex with malformed YAML", () => {
  it("skips the malformed note and keeps the other notes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-assemble-yaml-"));
    try {
      fs.writeFileSync(path.join(dir, "bad.md"), "---\ntitle: [unclosed\n---\nbody");
      fs.writeFileSync(path.join(dir, "good.md"), "# good");
      const index = await buildVaultIndex(dir);
      expect(index.notesBySlug["bad"]).toBeUndefined();
      expect(index.notesBySlug["good"]).toBeDefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("publishedAssets", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-published-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(rel: string, data: string) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
  }

  it("contains NFC paths of referenced assets only (Review Focus 4)", async () => {
    write("img one.png", "png");
    write("sub/" + "ảnh.png".normalize("NFD"), "png");
    write("private.pdf", "%PDF");
    write("hidden.png", "png");
    write("remote.png", "png");
    write("anchor.png", "png");
    write("drafted.png", "png");
    write("doc.pdf", "%PDF");
    write(
      "note.md",
      [
        "![[img one.png|200]]",
        "![](sub/ảnh.png)",
        "[spec](doc.pdf#page=2)",
        "%% ![[hidden.png]] %%",
        "![x](https://example.com/remote.png) [a](#anchor.png)",
      ].join("\n")
    );
    write("draft.md", "---\ndraft: true\n---\n![[drafted.png]]");

    const index = await buildVaultIndex(dir);
    expect([...index.publishedAssets.keys()].sort()).toEqual(
      ["doc.pdf", "img one.png", "sub/ảnh.png"].sort()
    );
    // The value is the on-disk (here NFD) path the route opens.
    expect(index.publishedAssets.get("sub/ảnh.png")).toBe("sub/" + "ảnh.png".normalize("NFD"));
    expect(index.publishedAssets.has("private.pdf")).toBe(false);
  });

  it("includes canvas file nodes and group backgrounds", async () => {
    write("a.png", "png");
    write("bg.png", "png");
    write("other.png", "png");
    write("text-node.png", "png");
    write(
      "board.canvas",
      JSON.stringify({
        nodes: [
          { id: "1", type: "file", file: "a.png", x: 0, y: 0, width: 10, height: 10 },
          { id: "2", type: "group", background: "bg.png", x: 0, y: 0, width: 10, height: 10 },
          { id: "3", type: "file", file: "missing.png", x: 0, y: 0, width: 10, height: 10 },
          { id: "4", type: "text", text: "![[text-node.png]] %%![[other.png]]%%", x: 0, y: 0, width: 10, height: 10 },
        ],
        edges: [],
      })
    );
    const index = await buildVaultIndex(dir);
    expect([...index.publishedAssets.keys()].sort()).toEqual(["a.png", "bg.png", "text-node.png"]);
  });

  it("resolves canvas text-node refs the way the canvas renderer does (slug \"\")", async () => {
    write("pic.png", "png");
    write("sub/x/pic.png", "png");
    write(
      "sub/board.canvas",
      JSON.stringify({
        nodes: [{ id: "1", type: "text", text: "![](x/pic.png)", x: 0, y: 0, width: 10, height: 10 }],
        edges: [],
      })
    );
    const index = await buildVaultIndex(dir);
    const parsed = await parseCanvasFile(index.canvasesBySlug["sub/board.canvas"], index);
    const srcs = [...(parsed.nodes[0].html ?? "").matchAll(/src="\/api\/v\/[^/"]+\/assets\/([^"]+)"/g)].map((m) =>
      decodeURIComponent(m[1])
    );
    expect(srcs).toHaveLength(1);
    // Every URL the renderer emits is published, and nothing else is.
    expect([...index.publishedAssets.keys()]).toEqual(srcs);
  });

  it("includes reference-style images/links and URLs with balanced parentheses", async () => {
    write("ref.png", "png");
    write("ref2.pdf", "%PDF");
    write("paren(1).png", "png");
    write("remote.png", "png");
    write(
      "note.md",
      [
        "![a][r] and [doc][d]",
        "",
        "[r]: ref.png",
        '   [d]: <ref2.pdf> "title"',
        "[x]: https://example.com/remote.png",
        "",
        "![](paren(1).png)",
      ].join("\n")
    );
    const index = await buildVaultIndex(dir);
    expect([...index.publishedAssets.keys()].sort()).toEqual(["paren(1).png", "ref.png", "ref2.pdf"]);
  });
});
