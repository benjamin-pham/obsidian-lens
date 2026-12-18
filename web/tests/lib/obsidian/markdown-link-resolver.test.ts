import { describe, expect, it } from "vitest";
import {
  resolveMarkdownTarget,
  tryResolveAssetPath,
} from "@/lib/obsidian/markdown-link-resolver";
import type {
  ObsidianCanvas,
  ObsidianNote,
  VaultIndex,
} from "@/lib/obsidian/types";

function makeNote(
  slug: string,
  overrides: Partial<ObsidianNote> = {}
): ObsidianNote {
  const parts = slug.split("/");
  const defaultTitle = parts[parts.length - 1];
  return {
    slug,
    filePath: `${slug}.md`,
    title: overrides.title ?? defaultTitle,
    tags: overrides.tags ?? [],
    aliases: overrides.aliases ?? [],
    rawContent: overrides.rawContent ?? `# ${defaultTitle}`,
    excerpt: overrides.excerpt ?? "",
    frontmatter: overrides.frontmatter ?? {},
    wordCount: overrides.wordCount ?? 0,
    charCount: overrides.charCount ?? 0,
    ...overrides,
  };
}

function makeCanvas(slug: string): ObsidianCanvas {
  const parts = slug.split("/");
  const fileName = parts[parts.length - 1];
  return {
    slug,
    filePath: slug,
    title: fileName.replace(/\.canvas$/i, ""),
    rawJson: '{"nodes":[],"edges":[]}',
  };
}

function makeIndex(
  notes: ObsidianNote[],
  options: {
    canvases?: ObsidianCanvas[];
    assetsByName?: Record<string, string>;
  } = {}
): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = Object.create(null);
  for (const note of notes) {
    notesBySlug[note.slug] = note;
  }
  const canvasesBySlug: Record<string, ObsidianCanvas> = Object.create(null);
  for (const canvas of options.canvases ?? []) {
    canvasesBySlug[canvas.slug] = canvas;
  }
  const assetsByName: Record<string, string> = Object.create(null);
  for (const [k, v] of Object.entries(options.assetsByName ?? {})) {
    assetsByName[k] = v;
  }
  return {
    notesBySlug,
    canvasesBySlug,
    tree: [],
    backlinksBySlug: Object.create(null),
    outgoingLinksBySlug: Object.create(null),
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
    publishedAssets: new Map<string, string>(),
    vault: "demo",
  };
}

describe("resolveMarkdownTarget", () => {
  it("classifies external URLs and protocol-relative URLs as external", () => {
    const index = makeIndex([makeNote("example")]);

    expect(resolveMarkdownTarget("https://example.com", "a.md", index)).toEqual({
      kind: "external",
    });
    expect(resolveMarkdownTarget("mailto:a@b.com", "a.md", index)).toEqual({
      kind: "external",
    });
    expect(resolveMarkdownTarget("obsidian://open?vault=demo", "a.md", index)).toEqual({
      kind: "external",
    });
    expect(resolveMarkdownTarget("//cdn.example.com/lib.js", "a.md", index)).toEqual({
      kind: "external",
    });
  });

  it("classifies same-note hashes and empty URLs as hash targets", () => {
    const index = makeIndex([]);

    expect(resolveMarkdownTarget("#Heading One", "a.md", index)).toEqual({
      kind: "hash",
      heading: "Heading One",
    });
    expect(resolveMarkdownTarget("#Heading%20One", "a.md", index)).toEqual({
      kind: "hash",
      heading: "Heading One",
    });
    expect(resolveMarkdownTarget("#^block-1", "a.md", index)).toEqual({
      kind: "hash",
      heading: "^block-1",
    });
    expect(resolveMarkdownTarget("#", "a.md", index)).toEqual({
      kind: "hash",
      heading: "",
    });
    expect(resolveMarkdownTarget("", "a.md", index)).toEqual({
      kind: "hash",
      heading: "",
    });
  });

  it("resolves relative, extensionless, encoded, and fragment note paths", () => {
    const rootNote = makeNote("root");
    const bNote = makeNote("b");
    const subCNote = makeNote("sub/c");
    const myNote = makeNote("My Note");
    const index = makeIndex([rootNote, bNote, subCNote, myNote]);

    expect(resolveMarkdownTarget("./b.md", "a.md", index)).toEqual({
      kind: "note",
      note: bNote,
    });
    expect(resolveMarkdownTarget("../root.md", "sub/a.md", index)).toEqual({
      kind: "note",
      note: rootNote,
    });
    expect(resolveMarkdownTarget("sub/c.md#Sec", "a.md", index)).toEqual({
      kind: "note",
      note: subCNote,
      heading: "Sec",
    });
    expect(resolveMarkdownTarget("My%20Note.md", "a.md", index)).toEqual({
      kind: "note",
      note: myNote,
    });
    expect(resolveMarkdownTarget("b", "a.md", index)).toEqual({
      kind: "note",
      note: bNote,
    });
    expect(resolveMarkdownTarget("./sub/c", "a.md", index)).toEqual({
      kind: "note",
      note: subCNote,
    });
  });

  it("prefers relative matches over root/same-name matches", () => {
    const rootFoo = makeNote("foo");
    const subIndex = makeNote("sub", { filePath: "sub/index.md" });
    const subFoo = makeNote("sub/foo");
    const index = makeIndex([rootFoo, subIndex, subFoo]);

    expect(resolveMarkdownTarget("foo.md", "sub/index.md", index)).toEqual({
      kind: "note",
      note: subFoo,
    });
    expect(resolveMarkdownTarget("./foo.md", "sub/index.md", index)).toEqual({
      kind: "note",
      note: subFoo,
    });
    expect(resolveMarkdownTarget("foo", "sub/index.md", index)).toEqual({
      kind: "note",
      note: subFoo,
    });
    expect(resolveMarkdownTarget("foo.md", "root.md", index)).toEqual({
      kind: "note",
      note: rootFoo,
    });
  });

  it("resolves subfolder index.md targets relatively", () => {
    const rootIndex = makeNote("index", { filePath: "index.md" });
    const subIndex = makeNote("sub", { filePath: "sub/index.md" });
    const subOther = makeNote("sub/other");
    const index = makeIndex([rootIndex, subIndex, subOther]);

    expect(resolveMarkdownTarget("./index.md", "sub/other.md", index)).toEqual({
      kind: "note",
      note: subIndex,
    });
  });

  it("resolves vault-root /sub/c.md paths from vault root rather than current folder", () => {
    const subC = makeNote("sub/c");
    const nestedSubC = makeNote("other/sub/c");
    const index = makeIndex([subC, nestedSubC]);

    expect(resolveMarkdownTarget("/sub/c.md", "other/page.md", index)).toEqual({
      kind: "note",
      note: subC,
    });
  });

  it("rejects path traversal escaping vault root as unresolved", () => {
    const outsideNote = makeNote("outside");
    const index = makeIndex([outsideNote], {
      assetsByName: { "outside.pdf": "outside.pdf" },
    });

    expect(resolveMarkdownTarget("../../outside.md", "sub/a.md", index)).toEqual({
      kind: "unresolved",
      targetHint: "../../outside.md",
    });
    expect(resolveMarkdownTarget("../outside.md", "a.md", index)).toEqual({
      kind: "unresolved",
      targetHint: "../outside.md",
    });
    expect(resolveMarkdownTarget("../../outside.pdf", "sub/a.md", index)).toEqual({
      kind: "unresolved",
      targetHint: "../../outside.pdf",
    });
  });

  it("resolves relative and fallback canvas links", () => {
    const rootBoard = makeCanvas("board.canvas");
    const subBoard = makeCanvas("sub/board.canvas");
    const index = makeIndex([], { canvases: [rootBoard, subBoard] });

    expect(resolveMarkdownTarget("./board.canvas", "a.md", index)).toEqual({
      kind: "canvas",
      canvas: rootBoard,
    });
    expect(resolveMarkdownTarget("./board.canvas", "sub/a.md", index)).toEqual({
      kind: "canvas",
      canvas: subBoard,
    });
  });

  it("resolves asset links with query params and fragments, and prefers relative assets", () => {
    const index = makeIndex([], {
      assetsByName: {
        "docs/spec.pdf": "docs/spec.pdf",
        "spec.pdf": "docs/spec.pdf",
        "photo.png": "assets/photo.png",
        "assets/photo.png": "assets/photo.png",
        "sub/photo.png": "sub/photo.png",
      },
    });

    expect(
      resolveMarkdownTarget("./docs/spec.pdf?dl=1#page=2", "a.md", index)
    ).toEqual({
      kind: "asset",
      assetPath: "docs/spec.pdf",
      fragment: "#page=2",
    });
    expect(resolveMarkdownTarget("photo.png", "a.md", index)).toEqual({
      kind: "asset",
      assetPath: "assets/photo.png",
      fragment: "",
    });
    expect(resolveMarkdownTarget("photo.png", "sub/a.md", index)).toEqual({
      kind: "asset",
      assetPath: "sub/photo.png",
      fragment: "",
    });
  });

  it("returns unresolved for missing notes and missing assets", () => {
    const index = makeIndex([makeNote("existing")]);

    expect(resolveMarkdownTarget("missing.md", "a.md", index)).toEqual({
      kind: "unresolved",
      targetHint: "missing.md",
    });
    expect(resolveMarkdownTarget("missing.pdf", "a.md", index)).toEqual({
      kind: "unresolved",
      targetHint: "missing.pdf",
    });
  });

  it("resolves empty fragment foo.md# to note without empty heading", () => {
    const fooNote = makeNote("foo");
    const index = makeIndex([fooNote]);

    const result = resolveMarkdownTarget("foo.md#", "a.md", index);
    expect(result).toEqual({ kind: "note", note: fooNote });
    expect("heading" in result).toBe(false);
  });
});

describe("tryResolveAssetPath", () => {
  it("resolves relative, case-insensitive, vault-root, and basename assets, returning null when absent", () => {
    const index = makeIndex([], {
      assetsByName: {
        "sub/Photo.PNG": "sub/Photo.PNG",
        "docs/Spec.PDF": "docs/Spec.PDF",
        "Spec.PDF": "docs/Spec.PDF",
        "photo.png": "other/photo.png",
      },
    });

    expect(tryResolveAssetPath("./photo.png", "sub/note.md", index)).toBe("sub/Photo.PNG");
    expect(tryResolveAssetPath("/photo.png", "sub/note.md", index)).toBe("other/photo.png");
    expect(tryResolveAssetPath("docs/spec.pdf?dl=1#page=2", "sub/note.md", index)).toBe(
      "docs/Spec.PDF"
    );
    expect(tryResolveAssetPath("missing.png", "sub/note.md", index)).toBeNull();
    expect(tryResolveAssetPath("../../photo.png", "sub/note.md", index)).toBeNull();
  });
});
