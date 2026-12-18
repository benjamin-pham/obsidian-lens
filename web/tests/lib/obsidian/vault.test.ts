import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildVaultIndex,
  getBacklinksForSlug,
  getCanvasBySlug,
  getNoteBySlug,
  getOutgoingLinksForSlug,
  getUnlinkedMentionsForSlug,
  resolveWikiLink,
} from "@/lib/obsidian/vault";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { parseVaultEntry } from "@/lib/obsidian/vault-entry";

function writeFixtureFile(root: string, relPath: string, content: string) {
  const fullPath = path.join(root, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, "utf8");
}

describe("vault indexer & wikilink engine", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "knowledge-vault-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("ignores .obsidian/, .trash/, hidden dot-files, and draft: true notes", async () => {
    writeFixtureFile(tmpDir, ".obsidian/app.json", '{"theme":"obsidian"}');
    writeFixtureFile(tmpDir, ".obsidian/hidden-note.md", "# Should not index");
    writeFixtureFile(tmpDir, ".trash/deleted.md", "# Deleted");
    writeFixtureFile(tmpDir, ".secret/secret.md", "# Secret");
    writeFixtureFile(tmpDir, ".hidden.md", "# Hidden");
    writeFixtureFile(
      tmpDir,
      "draft-only/secret-draft.md",
      "---\ndraft: true\n---\nLinks to [[public-note]]"
    );
    writeFixtureFile(
      tmpDir,
      "public-note.md",
      "---\ntitle: Public Note\ntags: [demo, test]\n---\nHello world."
    );
    writeFixtureFile(tmpDir, "assets/diagram.png", "fake-png");
    writeFixtureFile(tmpDir, ".obsidian/icon.png", "ignored-png");

    const index = await buildVaultIndex(tmpDir);

    expect(Object.keys(index.notesBySlug)).toEqual(["public-note"]);
    expect(index.notesBySlug["public-note"].title).toBe("Public Note");
    expect(index.notesBySlug["public-note"].tags).toEqual(["demo", "test"]);
    expect(index.tree).toEqual([
      { name: "Public Note", slug: "public-note", path: "public-note.md", type: "file" },
    ]);
    expect(index.backlinksBySlug["public-note"]).toBeUndefined();
    expect(index.graph.nodes).toHaveLength(1);
    expect(index.graph.links).toEqual([]);
    expect(index.assetsByName["diagram.png"]).toBe("assets/diagram.png");
    expect(index.assetsByName["assets/diagram.png"]).toBe("assets/diagram.png");
    expect(index.assetsByName["icon.png"]).toBeUndefined();
  });

  it("maps index.md inside a subfolder to the folder slug and builds TreeNode[]", async () => {
    writeFixtureFile(tmpDir, "index.md", "---\ntitle: Home\n---\nWelcome");
    writeFixtureFile(
      tmpDir,
      "guides/index.md",
      "---\ntitle: Guides\n---\nGuides overview"
    );
    writeFixtureFile(tmpDir, "guides/getting-started.md", "# Getting Started");
    writeFixtureFile(tmpDir, "alpha.md", "# Alpha");

    const index = await buildVaultIndex(tmpDir);

    expect(index.notesBySlug["index"]?.title).toBe("Home");
    expect(index.notesBySlug["guides"]?.title).toBe("Guides");
    expect(index.notesBySlug["guides/index"]).toBeUndefined();
    expect(index.notesBySlug["guides/getting-started"]).toBeDefined();

    // Folders come first, then files sorted alphabetically
    expect(index.tree).toEqual([
      {
        name: "guides",
        slug: "guides",
        path: "guides",
        type: "folder",
        children: [
          {
            name: "getting-started",
            slug: "guides/getting-started",
            path: "guides/getting-started.md",
            type: "file",
          },
        ],
      },
      { name: "alpha", slug: "alpha", path: "alpha.md", type: "file" },
      { name: "Home", slug: "index", path: "index.md", type: "file" },
    ]);

    expect(resolveWikiLink("guides", index).note?.slug).toBe("guides");
    expect(resolveWikiLink("guides/index", index).note?.slug).toBe("guides");
  });

  it("resolves short-name, folder/note, pipe alias, heading, and frontmatter aliases", async () => {
    writeFixtureFile(
      tmpDir,
      "concepts/knowledge-graph.md",
      "---\ntitle: Knowledge Graph\naliases:\n  - KG\n  - Link Graph\n---\nGraph content."
    );
    writeFixtureFile(
      tmpDir,
      "notes/short-name.md",
      "---\naliases: Shorty\n---\nShort note body."
    );

    const index = await buildVaultIndex(tmpDir);

    expect(resolveWikiLink("short-name", index)).toMatchObject({
      note: expect.objectContaining({ slug: "notes/short-name" }),
      heading: undefined,
    });

    expect(resolveWikiLink("concepts/knowledge-graph", index)).toMatchObject({
      note: expect.objectContaining({ slug: "concepts/knowledge-graph" }),
    });

    expect(resolveWikiLink("knowledge-graph|Graph Alias", index)).toMatchObject({
      note: expect.objectContaining({ slug: "concepts/knowledge-graph" }),
      heading: undefined,
    });

    expect(
      resolveWikiLink("concepts/knowledge-graph#Architecture|See Arch", index)
    ).toEqual({
      note: index.notesBySlug["concepts/knowledge-graph"],
      heading: "Architecture",
    });

    expect(resolveWikiLink("KG", index).note?.slug).toBe(
      "concepts/knowledge-graph"
    );
    expect(resolveWikiLink("Link Graph#Nodes", index)).toEqual({
      note: index.notesBySlug["concepts/knowledge-graph"],
      heading: "Nodes",
    });
    expect(resolveWikiLink("Shorty", index).note?.slug).toBe("notes/short-name");
    expect(resolveWikiLink("missing-note", index)).toEqual({
      note: null,
      heading: undefined,
    });
  });

  it("handles duplicate filenames across folders deterministically", async () => {
    writeFixtureFile(tmpDir, "a/dup.md", "In folder A");
    writeFixtureFile(tmpDir, "b/dup.md", "In folder B");

    const index = await buildVaultIndex(tmpDir);

    expect(resolveWikiLink("b/dup", index).note?.slug).toBe("b/dup");
    expect(resolveWikiLink("a/dup", index).note?.slug).toBe("a/dup");
    expect(resolveWikiLink("dup", index).note?.slug).toBe("a/dup");
  });

  it("handles Vietnamese/Unicode filenames with spaces", async () => {
    writeFixtureFile(tmpDir, "Ghi chú.md", "Nội dung ghi chú tiếng Việt.");
    writeFixtureFile(
      tmpDir,
      "lập trình/Ghi chú lập trình.md",
      "Tham khảo [[Ghi chú]] và [[Ghi%20ch%C3%BA]]."
    );

    const index = await buildVaultIndex(tmpDir);

    expect(index.notesBySlug["Ghi chú"]?.title).toBe("Ghi chú");
    expect(index.notesBySlug["lập trình/Ghi chú lập trình"]?.title).toBe(
      "Ghi chú lập trình"
    );
    expect(resolveWikiLink("Ghi chú", index).note?.slug).toBe("Ghi chú");
    expect(resolveWikiLink("Ghi%20ch%C3%BA", index).note?.slug).toBe("Ghi chú");
    expect(
      resolveWikiLink("lập trình/Ghi chú lập trình", index).note?.slug
    ).toBe("lập trình/Ghi chú lập trình");
  });

  it("computes backlinks with excerpts and graph nodes/links while excluding code blocks", async () => {
    writeFixtureFile(
      tmpDir,
      "alpha.md",
      [
        "---",
        "title: Alpha Note",
        "---",
        "Alpha connects to [[beta|Beta Link]] and again to [[beta#Section]].",
        "",
        "Also ignore inline code `[[gamma]]` and [[missing-note]].",
        "",
        "```markdown",
        "Inside fenced block [[gamma]] should be ignored.",
        "```",
        "",
        "Self link [[alpha]] should not create a self-edge.",
      ].join("\n")
    );
    writeFixtureFile(tmpDir, "beta.md", "Beta links to [[gamma]].");
    writeFixtureFile(tmpDir, "gamma.md", "Gamma leaf note.");

    const index = await buildVaultIndex(tmpDir);

    expect(index.backlinksBySlug["beta"]).toEqual([
      {
        sourceSlug: "alpha",
        sourceTitle: "Alpha Note",
        excerpt:
          "Alpha connects to [[beta|Beta Link]] and again to [[beta#Section]].",
      },
    ]);
    expect(index.backlinksBySlug["gamma"]).toEqual([
      {
        sourceSlug: "beta",
        sourceTitle: "beta",
        excerpt: "Beta links to [[gamma]].",
      },
    ]);
    expect(index.backlinksBySlug["alpha"]).toBeUndefined();

    expect(index.graph.nodes.map((n) => n.id)).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);
    expect(index.graph.links).toEqual([
      { source: "alpha", target: "beta" },
      { source: "beta", target: "gamma" },
    ]);
  });

  it("handles heading-only links, .md suffix, NFD Unicode, tilde fences, and default knowledge vault", async () => {
    writeFixtureFile(tmpDir, "Ghi chú.md", "Nội dung.");
    writeFixtureFile(
      tmpDir,
      "source.md",
      [
        "Link with extension [[Ghi chú.md]] and heading [[#Local Heading]].",
        "Multi-backtick inline ``[[Ghi chú]]`` is ignored.",
        "~~~",
        "[[Ghi chú]] inside tilde fence is ignored.",
        "~~~",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);

    expect(resolveWikiLink("#Local Heading", index)).toEqual({
      note: null,
      heading: "Local Heading",
    });
    expect(resolveWikiLink("Ghi chu\u0301.md", index).note?.slug).toBe(
      "Ghi chú"
    );
    expect(index.backlinksBySlug["Ghi chú"]).toHaveLength(1);

    const realVaultIndex = await buildVaultIndex(path.resolve(process.cwd(), "../knowledge/demo"));
    expect(Object.keys(realVaultIndex.notesBySlug).length).toBeGreaterThan(0);
    expect(
      Object.keys(realVaultIndex.notesBySlug).some((slug) =>
        slug.startsWith(".obsidian")
      )
    ).toBe(false);
  });

  it("safely returns null/empty for Object.prototype property slugs like toString and constructor", async () => {
    writeFixtureFile(tmpDir, "alpha.md", "# Alpha");
    const index = await buildVaultIndex(tmpDir);

    expect(getNoteBySlug(index, "toString")).toBeNull();
    expect(getNoteBySlug(index, "constructor")).toBeNull();
    expect(getBacklinksForSlug(index, "toString")).toEqual([]);
    expect(getBacklinksForSlug(index, "constructor")).toEqual([]);
    expect(getNoteBySlug(index, "alpha")?.slug).toBe("alpha");
  });

  it("normalizes frontmatter, extracts inline tags, and computes word/char stats", async () => {
    writeFixtureFile(
      tmpDir,
      "meta-note.md",
      [
        "---",
        "title: Meta Note",
        "date: 2026-12-08",
        "published: true",
        "rating: 5",
        "tags:",
        "  - meta-tag",
        "---",
        "",
        "Hello #dev/web and #tiếng-việt world!",
        "Ignore #123 and https://example.com/#frag and `#in-code`.",
        "",
        "```ts",
        "const x = '#in-fence';",
        "```",
        "",
        "%% #in-comment secret words %%",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);
    const note = getNoteBySlug(index, "meta-note");

    expect(note).not.toBeNull();
    expect(note?.frontmatter.date).toBe("2026-12-08");
    expect(note?.frontmatter.published).toBe(true);
    expect(note?.frontmatter.rating).toBe(5);
    expect(note?.tags).toEqual(["meta-tag", "dev/web", "tiếng-việt"]);
    expect(note?.wordCount).toBeGreaterThan(0);
    expect(note?.charCount).toBeGreaterThan(note!.wordCount);
  });

  it("strips %%comments%% from note.excerpt", async () => {
    writeFixtureFile(
      tmpDir,
      "excerpt-comment.md",
      "%% private draft %%\nPublic summary line."
    );
    const index = await buildVaultIndex(tmpDir);
    const note = getNoteBySlug(index, "excerpt-comment");
    expect(note?.excerpt).toBe("Public summary line.");
    expect(note?.excerpt).not.toContain("private draft");
  });

  it("ignores [[#Heading]] wikilinks in extractInlineTags while extracting formatted **#tag** and ==#tag==", async () => {
    writeFixtureFile(
      tmpDir,
      "tag-edge.md",
      [
        "See [[#Overview]] and ![[#Section]] and [[other - #Heading]].",
        "Formatted **#urgent** and ==#highlight-tag==.",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);
    const note = getNoteBySlug(index, "tag-edge");

    expect(note?.tags).toEqual(["urgent", "highlight-tag"]);
  });

  it("computes outgoingLinksBySlug (resolved + unresolved, deduplicated) and GraphNode tags/folder", async () => {
    writeFixtureFile(
      tmpDir,
      "projects/alpha.md",
      [
        "---",
        "title: Alpha Project",
        "tags: [dev/nextjs, planning]",
        "---",
        "Links to [[beta]], [[beta#Heading]], [[missing-note]], and [[#Local]].",
      ].join("\n")
    );
    writeFixtureFile(tmpDir, "beta.md", "---\ntitle: Beta\n---\nBody");

    const index = await buildVaultIndex(tmpDir);

    expect(getOutgoingLinksForSlug(index, "projects/alpha")).toEqual([
      {
        rawTarget: "beta",
        targetTitle: "Beta",
        targetSlug: "beta",
        resolved: true,
      },
      {
        rawTarget: "missing-note",
        targetTitle: "missing-note",
        resolved: false,
      },
    ]);
    expect(getOutgoingLinksForSlug(index, "toString")).toEqual([]);

    const alphaNode = index.graph.nodes.find((n) => n.slug === "projects/alpha");
    expect(alphaNode?.tags).toEqual(["dev/nextjs", "planning"]);
    expect(alphaNode?.folder).toBe("projects");
  });

  it("computes unlinked mentions with word boundaries while ignoring wikilinks, code, comments, and short terms", async () => {
    writeFixtureFile(
      tmpDir,
      "react.md",
      "---\ntitle: React\naliases: [ReactJS]\n---\nBody"
    );
    writeFixtureFile(tmpDir, "ai.md", "---\ntitle: AI\n---\nShort title < 3 chars");
    writeFixtureFile(
      tmpDir,
      "notes.md",
      [
        "Using ReactJS in production and react hooks.",
        "Reaction time and AI should not match.",
        "Linked [[React]] and `React` and %% React %% should not match.",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);
    const mentions = getUnlinkedMentionsForSlug(index, "react");

    expect(mentions).toHaveLength(1);
    expect(mentions[0].sourceSlug).toBe("notes");
    expect(mentions[0].matchedTerm.toLowerCase()).toBe("reactjs");
    expect(mentions[0].excerpt).toContain("Using ReactJS in production");

    expect(getUnlinkedMentionsForSlug(index, "ai")).toEqual([]);
    expect(getUnlinkedMentionsForSlug(index, "toString")).toEqual([]);
  });

  it("builds hierarchical tagTree without double-counting unique notes on parent tags", async () => {
    writeFixtureFile(
      tmpDir,
      "one.md",
      "---\ntags: [dev/nextjs, dev/react]\n---\nBody"
    );
    writeFixtureFile(tmpDir, "two.md", "---\ntags: [dev/nextjs, ops]\n---\nBody");

    const index = await buildVaultIndex(tmpDir);

    expect(index.tagTree).toEqual([
      {
        name: "dev",
        fullTag: "dev",
        count: 2,
        children: [
          { name: "nextjs", fullTag: "dev/nextjs", count: 2, children: [] },
          { name: "react", fullTag: "dev/react", count: 1, children: [] },
        ],
      },
      {
        name: "ops",
        fullTag: "ops",
        count: 1,
        children: [],
      },
    ]);
  });

  it("indexes .canvas files without colliding with same-named .md notes and adds them to TreeNode[]", async () => {
    writeFixtureFile(tmpDir, "Projects/Architecture.md", "# Architecture Note");
    writeFixtureFile(
      tmpDir,
      "Projects/Architecture.canvas",
      JSON.stringify({ nodes: [], edges: [] })
    );

    const index = await buildVaultIndex(tmpDir);

    expect(getNoteBySlug(index, "Projects/Architecture")?.title).toBe(
      "Architecture"
    );
    expect(getCanvasBySlug(index, "Projects/Architecture.canvas")?.title).toBe(
      "Architecture"
    );
    expect(getCanvasBySlug(index, "toString")).toBeNull();

    const projectsFolder = index.tree.find((n) => n.name === "Projects");
    expect(projectsFolder?.children).toEqual([
      { name: "Architecture", slug: "Projects/Architecture", path: "Projects/Architecture.md", type: "file" },
      {
        name: "Architecture",
        slug: "Projects/Architecture.canvas",
        path: "Projects/Architecture.canvas",
        type: "file",
        kind: "canvas",
      },
    ]);
  });

  it("treats a missing vault directory as an empty vault", async () => {
    const index = await buildVaultIndex(path.join(tmpDir, "does-not-exist"));
    expect(index.notesBySlug).toEqual({});
    expect(index.canvasesBySlug).toEqual({});
    expect(index.tree).toEqual([]);
    expect(index.graph).toEqual({ nodes: [], links: [] });
  });

  it("still fails loudly when the vault path is not a directory", async () => {
    const filePath = path.join(tmpDir, "not-a-dir.md");
    fs.writeFileSync(filePath, "# x");
    await expect(buildVaultIndex(filePath)).rejects.toThrow();
  });

  it("resolves relative markdown links into backlinksBySlug, outgoingLinksBySlug, and graph.links", async () => {
    writeFixtureFile(tmpDir, "root.md", "---\ntitle: Root Note\n---\n# Root\n");
    writeFixtureFile(tmpDir, "other/b.md", "---\ntitle: Other B\n---\n# Other B\n");
    writeFixtureFile(tmpDir, "sub/b.md", "---\ntitle: Sub B\n---\n# B\n");
    writeFixtureFile(
      tmpDir,
      "sub/a.md",
      [
        "---",
        "title: Sub A",
        "---",
        "See [B](./b.md) and [Root](../root.md#Heading) and [B again](./b.md#Other) and [[root]] and [Self](./a.md).",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);

    expect(getOutgoingLinksForSlug(index, "sub/a")).toEqual([
      {
        rawTarget: "./b.md",
        targetTitle: "Sub B",
        targetSlug: "sub/b",
        resolved: true,
      },
      {
        rawTarget: "../root.md#Heading",
        targetTitle: "Root Note",
        targetSlug: "root",
        resolved: true,
      },
    ]);
    expect(getBacklinksForSlug(index, "other/b")).toEqual([]);
    expect(getBacklinksForSlug(index, "sub/b")).toEqual([
      {
        sourceSlug: "sub/a",
        sourceTitle: "Sub A",
        excerpt:
          "See [B](./b.md) and [Root](../root.md#Heading) and [B again](./b.md#Other) and [[root]] and [Self](./a.md).",
      },
    ]);
    expect(getBacklinksForSlug(index, "root")).toEqual([
      {
        sourceSlug: "sub/a",
        sourceTitle: "Sub A",
        excerpt:
          "See [B](./b.md) and [Root](../root.md#Heading) and [B again](./b.md#Other) and [[root]] and [Self](./a.md).",
      },
    ]);
    expect(index.graph.links).toEqual([
      { source: "sub/a", target: "sub/b" },
      { source: "sub/a", target: "root" },
    ]);
  });

  it("skips markdown links to assets, canvases, external URLs, and #hash anchors", async () => {
    writeFixtureFile(tmpDir, "docs/spec.pdf", "pdf-bytes");
    writeFixtureFile(tmpDir, "board.canvas", JSON.stringify({ nodes: [], edges: [] }));
    writeFixtureFile(
      tmpDir,
      "index.md",
      [
        "See [Spec](docs/spec.pdf), [Board](board.canvas),",
        "[Web](https://example.com), and [Top](#top).",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir);

    expect(getOutgoingLinksForSlug(index, "index")).toEqual([]);
    expect(index.backlinksBySlug).toEqual({});
    expect(index.graph.links).toEqual([]);
  });

  it("records unresolved .md and extensionless markdown links while skipping unresolved non-.md extensions and trailing-slash directory links", async () => {
    writeFixtureFile(
      tmpDir,
      "notes.md",
      "Check [Missing](missing.md), [NoExt](dir.v1/missing-note), [MissingPdf](missing.pdf), and [Folder](sub/)."
    );

    const index = await buildVaultIndex(tmpDir);

    expect(getOutgoingLinksForSlug(index, "notes")).toEqual([
      {
        rawTarget: "missing.md",
        targetTitle: "missing.md",
        resolved: false,
      },
      {
        rawTarget: "dir.v1/missing-note",
        targetTitle: "dir.v1/missing-note",
        resolved: false,
      },
    ]);
    expect(index.backlinksBySlug).toEqual({});
    expect(index.graph.links).toEqual([]);
  });

  it("resolves subfolder index.md relative asset links against note.filePath in publishedAssets and rendered HTML", async () => {
    writeFixtureFile(tmpDir, "other/spec.pdf", "other-pdf");
    writeFixtureFile(tmpDir, "sub/spec.pdf", "sub-pdf");
    writeFixtureFile(tmpDir, "other/diagram.png", "other-png");
    writeFixtureFile(tmpDir, "sub/diagram.png", "sub-png");
    writeFixtureFile(
      tmpDir,
      "sub/index.md",
      [
        "---",
        "title: Sub Index",
        "---",
        "See [Spec](./spec.pdf), ![Diagram](./diagram.png), and ![[diagram.png]].",
      ].join("\n")
    );

    const index = await buildVaultIndex(tmpDir, "demo");
    expect(index.notesBySlug["sub"]?.filePath).toBe("sub/index.md");
    expect([...index.publishedAssets.keys()].sort()).toEqual([
      "sub/diagram.png",
      "sub/spec.pdf",
    ]);

    const parsed = await parseNoteMarkdown(
      index.notesBySlug["sub"].rawContent,
      "sub",
      index
    );
    expect(parsed.html).toContain(
      '<a href="/api/v/demo/assets/sub/spec.pdf">Spec</a>'
    );
    expect(parsed.html).toContain(
      'src="/api/v/demo/assets/sub/diagram.png"'
    );
    expect(parsed.html).not.toContain("other/spec.pdf");
    expect(parsed.html).not.toContain("other/diagram.png");
  });

  it("updates markdown link resolution, backlinks, and graph edges on incremental assembleVaultIndex", () => {
    const aEntry = parseVaultEntry("sub/a.md", "See [B](./b.md) and [Att](attachment).")!;
    const bEntry = parseVaultEntry("sub/b.md", "---\ntitle: B Note\n---\n# B")!;
    const attEntry = parseVaultEntry("sub/attachment", null)!;

    // 1. Target note missing -> unresolved
    const step1 = assembleVaultIndex([aEntry]);
    expect(getOutgoingLinksForSlug(step1, "sub/a")).toEqual([
      { rawTarget: "./b.md", targetTitle: "./b.md", resolved: false },
      { rawTarget: "attachment", targetTitle: "attachment", resolved: false },
    ]);
    expect(getBacklinksForSlug(step1, "sub/b")).toEqual([]);
    expect(step1.graph.links).toEqual([]);

    // 2. Add target note b.md -> resolved, backlinks & graph edge added
    const step2 = assembleVaultIndex([aEntry, bEntry], step1);
    expect(getOutgoingLinksForSlug(step2, "sub/a")).toEqual([
      {
        rawTarget: "./b.md",
        targetTitle: "B Note",
        targetSlug: "sub/b",
        resolved: true,
      },
      { rawTarget: "attachment", targetTitle: "attachment", resolved: false },
    ]);
    expect(getBacklinksForSlug(step2, "sub/b")).toEqual([
      {
        sourceSlug: "sub/a",
        sourceTitle: "a",
        excerpt: "See [B](./b.md) and [Att](attachment).",
      },
    ]);
    expect(step2.graph.links).toEqual([{ source: "sub/a", target: "sub/b" }]);

    // 3. Add extensionless asset (resolver tables unchanged, assetsByName changed) -> asset link skipped
    const step3 = assembleVaultIndex([aEntry, bEntry, attEntry], step2);
    expect(getOutgoingLinksForSlug(step3, "sub/a")).toEqual([
      {
        rawTarget: "./b.md",
        targetTitle: "B Note",
        targetSlug: "sub/b",
        resolved: true,
      },
    ]);

    // 4. Remove target note b.md and asset -> back to unresolved, backlinks & graph edge removed
    const step4 = assembleVaultIndex([aEntry], step3);
    expect(getOutgoingLinksForSlug(step4, "sub/a")).toEqual([
      { rawTarget: "./b.md", targetTitle: "./b.md", resolved: false },
      { rawTarget: "attachment", targetTitle: "attachment", resolved: false },
    ]);
    expect(getBacklinksForSlug(step4, "sub/b")).toEqual([]);
    expect(step4.graph.links).toEqual([]);
  });
});

