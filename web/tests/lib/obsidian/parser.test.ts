import { describe, expect, it } from "vitest";
import {
  extractHeadingSection,
  matchTrailingBlockId,
  parseAtxHeading,
  parseNoteMarkdown,
} from "@/lib/obsidian/parser";
import type {
  ObsidianCanvas,
  ObsidianNote,
  VaultIndex,
} from "@/lib/obsidian/types";

function makeNote(
  slug: string,
  rawContent: string,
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
    rawContent,
    excerpt: overrides.excerpt ?? rawContent.slice(0, 80),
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
  assetsByName: Record<string, string> = {},
  vault = "demo",
  canvases: ObsidianCanvas[] = []
): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const note of notes) {
    notesBySlug[note.slug] = note;
  }
  const canvasesBySlug: Record<string, ObsidianCanvas> = {};
  for (const canvas of canvases) {
    canvasesBySlug[canvas.slug] = canvas;
  }
  return {
    notesBySlug,
    canvasesBySlug,
    tree: [],
    backlinksBySlug: {},
    outgoingLinksBySlug: {},
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
    publishedAssets: new Map<string, string>(),
    vault,
  };
}

describe("parseNoteMarkdown vault-scoped URLs", () => {
  it("percent-encodes the vault name in wiki-link and image URLs", async () => {
    const index = makeIndex(
      [makeNote("target", "# T")],
      { "pic.png": "assets/pic.png" },
      "Dự án"
    );
    const result = await parseNoteMarkdown("[[target]] ![[pic.png]]", "src", index);
    expect(result.html).toContain('href="/v/D%E1%BB%B1%20%C3%A1n/notes/target"');
    expect(result.html).toContain('src="/api/v/D%E1%BB%B1%20%C3%A1n/assets/assets/pic.png"');
  });
});

describe("parseNoteMarkdown", () => {
  it("renders resolved wikilinks with alias, short name, and heading fragment", async () => {
    const index = makeIndex([
      makeNote("existing-note", "# Existing"),
      makeNote("concepts/knowledge-graph", "# Architecture\nDetails.", {
        aliases: ["KG"],
      }),
    ]);

    const result = await parseNoteMarkdown(
      "Link to [[existing-note|Display]], [[existing-note]], and [[KG#Architecture|See Arch]].",
      "home",
      index
    );

    expect(result.html).toContain('<a href="/v/demo/notes/existing-note">Display</a>');
    expect(result.html).toContain(
      '<a href="/v/demo/notes/existing-note">existing-note</a>'
    );
    expect(result.html).toContain(
      '<a href="/v/demo/notes/concepts/knowledge-graph#architecture">See Arch</a>'
    );
  });

  it("renders unresolved wikilinks with data-unresolved=\"true\", aria-disabled=\"true\", and no href", async () => {
    const index = makeIndex([makeNote("existing-note", "# Existing")]);

    const result = await parseNoteMarkdown(
      "Broken [[missing-note]] and [[other-missing|Custom Label]].",
      "home",
      index
    );

    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*>missing-note<\/a>/
    );
    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*>Custom Label<\/a>/
    );
    expect(result.html).toContain('aria-disabled="true"');
    expect(result.html).not.toContain("href=");
  });

  it("renders Obsidian callout syntax with data-callout attribute", async () => {
    const index = makeIndex([]);

    const result = await parseNoteMarkdown(
      "> [!warning] Title\n> Body",
      "home",
      index
    );

    expect(result.html).toContain('data-callout="warning"');
    expect(result.html).toContain("Title");
    expect(result.html).toContain("Body");
  });

  it("renders raw braces, angle-bracket tags, and LaTeX math safely without MDX errors", async () => {
    const index = makeIndex([]);

    const result = await parseNoteMarkdown(
      [
        "Raw { } and {expression} and <tag> in prose.",
        "",
        "Inline math: $E = mc^2$.",
        "",
        "$$",
        "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
        "$$",
      ].join("\n"),
      "math-note",
      index
    );

    expect(result.html).toContain("{ }");
    expect(result.html).toContain("{expression}");
    // Unknown raw HTML elements are unwrapped by the sanitizer (Obsidian/DOMPurify behaviour).
    expect(result.html).toContain("and  in prose.");
    expect(result.html).toContain("katex");
  });

  it("embeds child notes and halts embed cycles and deep chains at max depth 2", async () => {
    const noteA = makeNote("A", "# Note A\n\n![[B]]");
    const noteB = makeNote("B", "Inside B\n\n![[A]]");
    const childNote = makeNote("child-note", "Child **content** here.");
    const parentNote = makeNote("parent", "Parent intro\n\n![[child-note]]");

    const index = makeIndex([noteA, noteB, childNote, parentNote]);

    const embedded = await parseNoteMarkdown(
      parentNote.rawContent,
      "parent",
      index
    );
    expect(embedded.html).toContain("Parent intro");
    expect(embedded.html).toContain("Child <strong>content</strong> here.");

    const cyclic = await parseNoteMarkdown(noteA.rawContent, "A", index);
    expect(cyclic.html).toContain("Note A");
    expect(cyclic.html).toContain("Inside B");
    expect(cyclic.html).toMatch(/cycle/i);
  });

  it("enforces max embed depth of 2 for non-cyclic chains while allowing sibling embeds", async () => {
    const d = makeNote("D", "Level 3 D content");
    const c = makeNote("C", "Level 2 C content\n\n![[D]]");
    const b = makeNote("B", "Level 1 B content\n\n![[C]]");
    const a = makeNote("A", "Root A content\n\n![[B]]");
    const diamond = makeNote(
      "diamond",
      "First: ![[C]]\n\nSecond: ![[C]]"
    );

    const index = makeIndex([a, b, c, d, diamond]);

    const deepResult = await parseNoteMarkdown(a.rawContent, "A", index);
    expect(deepResult.html).toContain("Root A content");
    expect(deepResult.html).toContain("Level 1 B content");
    expect(deepResult.html).toContain("Level 2 C content");
    expect(deepResult.html).not.toContain("Level 3 D content");
    expect(deepResult.html).toMatch(/depth/i);

    const diamondResult = await parseNoteMarkdown(
      diamond.rawContent,
      "diamond",
      index
    );
    expect(
      diamondResult.html.match(/Level 2 C content/g)?.length ?? 0
    ).toBe(2);
  });

  it("rewrites image embeds to /api/v/demo/assets/* and ignores embeds inside code blocks", async () => {
    const index = makeIndex([], {
      "assets/diagram.png": "assets/diagram.png",
      "diagram.png": "assets/diagram.png",
    });

    const result = await parseNoteMarkdown(
      [
        "Image: ![[photo.png]]",
        "",
        "Indexed asset: ![[diagram.png]]",
        "",
        "Inline code: `![[photo.png]]`",
        "",
        "```markdown",
        "![[child-note]]",
        "```",
      ].join("\n"),
      "media",
      index
    );

    expect(result.html).toContain('src="/api/v/demo/assets/photo.png"');
    expect(result.html).toContain('src="/api/v/demo/assets/assets/diagram.png"');
    expect(result.html).toContain("<code>![[photo.png]]</code>");
    expect(result.html).not.toContain("obsidian-embed");
    expect(result.html.replace(/<[^>]+>/g, "")).toContain("![[child-note]]");
  });

  it("rewrites standard Markdown relative images to /api/v/demo/assets/* and leaves external/data/asset URLs untouched", async () => {
    const index = makeIndex([], {
      "assets/diagram.png": "assets/diagram.png",
    });

    const result = await parseNoteMarkdown(
      [
        "![diagram](./assets/diagram.png)",
        "",
        "![external](https://example.com/pic.png)",
        "",
        "![inline](data:image/png;base64,AAAA)",
      ].join("\n"),
      "home",
      index
    );

    expect(result.html).toContain('src="/api/v/demo/assets/assets/diagram.png"');
    expect(result.html).toContain('src="https://example.com/pic.png"');
    expect(result.html).toContain('src="data:image/png;base64,AAAA"');
  });

  it("extracts headings with id, text, and level for Outline TOC and deduplicates IDs", async () => {
    const index = makeIndex([]);

    const result = await parseNoteMarkdown(
      [
        "# Main Title",
        "## Overview",
        "### Details",
        "## Overview",
        "## Ghi chú lập trình",
      ].join("\n"),
      "toc-note",
      index
    );

    expect(result.headings).toEqual([
      { id: "main-title", text: "Main Title", level: 1 },
      { id: "overview", text: "Overview", level: 2 },
      { id: "details", text: "Details", level: 3 },
      { id: "overview-1", text: "Overview", level: 2 },
      { id: "ghi-chú-lập-trình", text: "Ghi chú lập trình", level: 2 },
    ]);

    expect(result.html).toContain('id="main-title"');
    expect(result.html).toContain('id="overview-1"');
    expect(result.html).toContain('id="ghi-chú-lập-trình"');
  });

  it("highlights fenced code blocks with dual themes and preserves mermaid blocks", async () => {
    const index = makeIndex([]);

    const result = await parseNoteMarkdown(
      [
        "```ts",
        "const answer: number = 42;",
        "```",
        "",
        "```mermaid",
        "graph TD;",
        "  A-->B;",
        "```",
      ].join("\n"),
      "code-note",
      index
    );

    expect(result.html).toContain("--shiki-light");
    expect(result.html).toContain("--shiki-dark");
    expect(result.html).toContain('class="language-mermaid"');
    expect(result.html).toContain("graph TD;");
  });

  it("strips inline and multiline %%comments%% outside code; an unclosed %% hides the rest of the note, including later fences (fail closed)", async () => {
    const index = makeIndex([]);
    const result = await parseNoteMarkdown(
      [
        "Visible %%hidden inline%% text.",
        "",
        "%%",
        "multiline secret",
        "%%",
        "",
        "Keep `%%literal-inline%%` and code:",
        "",
        "%% unclosed comment",
        "",
        "```ts",
        "const keep = '%%literal-fence%%';",
        "```",
      ].join("\n"),
      "comments-note",
      index
    );

    expect(result.html).toContain("Visible  text.");
    expect(result.html).not.toContain("hidden inline");
    expect(result.html).not.toContain("multiline secret");
    expect(result.html).not.toContain("unclosed comment");
    expect(result.html).toContain("%%literal-inline%%");
    expect(result.html).not.toContain("literal-fence");
    expect(result.html).not.toContain("const keep");
  });

  it("renders ==highlights== outside code blocks and inline code", async () => {
    const index = makeIndex([]);
    const result = await parseNoteMarkdown(
      [
        "This is ==important text== here.",
        "",
        "Inline `==not highlighted==` stays literal.",
      ].join("\n"),
      "highlight-note",
      index
    );

    expect(result.html).toContain('<mark class="obsidian-highlight">important text</mark>');
    expect(result.html).toContain("<code>==not highlighted==</code>");
  });

  it("renders inline #tags as clickable buttons while ignoring numbers, URLs, and code", async () => {
    const index = makeIndex([]);
    const result = await parseNoteMarkdown(
      [
        "Tag #dev/nextjs and #tiếng-việt here.",
        "Ignore #123 and https://example.com/a#sec and `#code-tag`.",
      ].join("\n"),
      "tags-note",
      index
    );

    expect(result.html).toContain(
      '<button type="button" class="obsidian-inline-tag" data-tag="dev/nextjs">#dev/nextjs</button>'
    );
    expect(result.html).toContain(
      '<button type="button" class="obsidian-inline-tag" data-tag="tiếng-việt">#tiếng-việt</button>'
    );
    expect(result.html).not.toContain('data-tag="123"');
    expect(result.html).not.toContain('data-tag="sec"');
    expect(result.html).not.toContain('data-tag="code-tag"');
  });

  it("renders collapsible callouts (+ open, - closed) as details/summary and leaves plain callouts as div", async () => {
    const index = makeIndex([]);
    const result = await parseNoteMarkdown(
      [
        "> [!tip]+ Open Title",
        "> Expanded body",
        "",
        "> [!warning]- Closed Title",
        "> Collapsed body",
        "",
        "> [!note] Plain Title",
        "> Standard body",
      ].join("\n"),
      "callout-fold-note",
      index
    );

    expect(result.html).toMatch(/<details[^>]*data-callout="tip"[^>]*open/);
    expect(result.html).toContain('<summary class="callout-title"');
    expect(result.html).toMatch(/<details[^>]*data-callout="warning"/);
    expect(result.html).not.toMatch(/<details[^>]*data-callout="warning"[^>]*open/);
    expect(result.html).toContain('<blockquote class="callout-note" data-callout="note"');
    expect(result.html).not.toMatch(/<details[^>]*data-callout="note"/);
  });

  it("supports image resize aliases (|300, |300x200) and marks images zoomable", async () => {
    const index = makeIndex([], {
      "photo.png": "assets/photo.png",
    });

    const result = await parseNoteMarkdown(
      [
        "![[photo.png|300]]",
        "",
        "![[photo.png|300x200]]",
        "",
        "![My Diagram|400](./photo.png)",
      ].join("\n"),
      "img-size-note",
      index
    );

    expect(result.html).toContain('alt="photo.png"');
    expect(result.html).toContain('width="300"');
    expect(result.html).toContain('height="200"');
    expect(result.html).toContain('alt="My Diagram"');
    expect(result.html).toContain('width="400"');
    expect(result.html).toContain('data-zoomable="true"');
  });

  it("renders PDF (with #page fragment), video, and audio embeds", async () => {
    const index = makeIndex([], {
      "guide.pdf": "docs/guide.pdf",
      "demo.mp4": "media/demo.mp4",
      "voice.mp3": "media/voice.mp3",
    });

    const result = await parseNoteMarkdown(
      [
        "![[guide.pdf#page=3]]",
        "",
        "![[demo.mp4]]",
        "",
        "![[voice.mp3]]",
      ].join("\n"),
      "media-note",
      index
    );

    expect(result.html).toContain("obsidian-pdf-embed");
    expect(result.html).toContain('src="/api/v/demo/assets/docs/guide.pdf#page=3"');
    // Same-origin PDF embeds stay unsandboxed so Chromium's PDF viewer loads.
    expect(result.html).toMatch(/<iframe src="\/api\/v\/demo\/assets\/docs\/guide\.pdf#page=3"[^>]*>/);
    expect(result.html).not.toContain("sandbox");
    expect(result.html).toContain('<video controls preload="metadata" src="/api/v/demo/assets/media/demo.mp4"');
    expect(result.html).toContain('<audio controls preload="metadata" src="/api/v/demo/assets/media/voice.mp3"');
  });

  it("attaches block-id anchors, strips ^block-id text, and resolves block wikilinks", async () => {
    const targetNote = makeNote(
      "target",
      "Target paragraph ^my-block-1\n\n- List item ^list-id",
      { title: "Target" }
    );
    const index = makeIndex([targetNote]);

    const targetResult = await parseNoteMarkdown(
      targetNote.rawContent,
      "target",
      index
    );
    expect(targetResult.html).toContain('<p id="block-my-block-1">Target paragraph</p>');
    expect(targetResult.html).toContain('<li id="block-list-id">List item</li>');
    expect(targetResult.html).not.toContain("^my-block-1");
    expect(targetResult.html).not.toContain("^list-id");

    const sourceResult = await parseNoteMarkdown(
      "See [[target#^my-block-1]] and [[#^local-id]].",
      "source",
      index
    );
    expect(sourceResult.html).toContain('href="/v/demo/notes/target#block-my-block-1"');
    expect(sourceResult.html).toContain('href="#block-local-id"');
  });

  it("embeds only the targeted heading section (with subheadings & code comments) or block, and shows missing notice when absent", async () => {
    const targetNote = makeNote(
      "target",
      [
        "# Intro",
        "Intro text.",
        "",
        "## Parent",
        "Parent body.",
        "",
        "### Child",
        "Child body.",
        "",
        "```bash",
        "# Sibling comment inside code",
        "echo ok",
        "```",
        "",
        "## Sibling",
        "Sibling body.",
        "",
        "Standalone block text ^blk-42",
      ].join("\n"),
      { title: "Target Note" }
    );
    const index = makeIndex([targetNote]);

    const headingEmbed = await parseNoteMarkdown(
      "![[target#Parent]]",
      "host",
      index
    );
    expect(headingEmbed.html).toContain("obsidian-embed-header");
    expect(headingEmbed.html).toContain("Target Note");
    expect(headingEmbed.html).toContain("Parent body.");
    expect(headingEmbed.html).toContain("Child body.");
    expect(headingEmbed.html).toContain("Sibling comment inside code");
    expect(headingEmbed.html).not.toContain("Intro text.");
    expect(headingEmbed.html).not.toContain("Sibling body.");

    const blockEmbed = await parseNoteMarkdown(
      "![[target#^blk-42]]",
      "host",
      index
    );
    expect(blockEmbed.html).toContain("Standalone block text");
    expect(blockEmbed.html).not.toContain("Intro text.");
    expect(blockEmbed.html).not.toContain("^blk-42");

    const missingEmbed = await parseNoteMarkdown(
      "![[target#Nonexistent]]",
      "host",
      index
    );
    expect(missingEmbed.html).toContain("obsidian-embed-missing");
    expect(missingEmbed.html).toContain("Section not found");
  });

  it("preserves ^block-id on headings, supports title-less collapsible callouts, strips comments before section slicing, and skips KaTeX math", async () => {
    const target = makeNote(
      "target",
      [
        "%%",
        "## Parent",
        "Commented out",
        "%%",
        "## Parent ^arch-1",
        "Real parent body.",
      ].join("\n"),
      { title: "Target" }
    );
    const index = makeIndex([target]);

    const targetParsed = await parseNoteMarkdown(target.rawContent, "target", index);
    expect(targetParsed.html).toContain('<h2 id="block-arch-1">Parent</h2>');
    expect(targetParsed.headings).toEqual([
      { id: "block-arch-1", text: "Parent", level: 2 },
    ]);

    const slicedEmbed = await parseNoteMarkdown("![[target#Parent]]", "host", index);
    expect(slicedEmbed.html).toContain("Real parent body.");
    expect(slicedEmbed.html).not.toContain("Commented out");

    const titlelessCallout = await parseNoteMarkdown(
      "> [!tip]+\n> Titleless body",
      "callout-notitle",
      index
    );
    expect(titlelessCallout.html).toMatch(/<details[^>]*data-callout="tip"[^>]*open/);
    expect(titlelessCallout.html).toContain('<summary class="callout-title"');

    const mathResult = await parseNoteMarkdown(
      "$\\text{item #a ==b==}$",
      "math-tags",
      index
    );
    expect(mathResult.html).not.toContain("obsidian-inline-tag");
    expect(mathResult.html).not.toContain("obsidian-highlight");
  });

  it("resolves [[Flow.canvas|My Board]] wikilinks to the canvas route", async () => {
    const index = makeIndex([]);
    index.canvasesBySlug["Projects/Flow.canvas"] = {
      slug: "Projects/Flow.canvas",
      filePath: "Projects/Flow.canvas",
      title: "Flow",
      rawJson: '{"nodes":[],"edges":[]}',
    };

    const result = await parseNoteMarkdown(
      "Open [[Flow.canvas|My Board]] now.",
      "index",
      index
    );
    expect(result.html).toContain(
      '<a href="/v/demo/notes/Projects/Flow.canvas">My Board</a>'
    );
  });
});

describe("linear heading and block-id helpers (F6, F7)", () => {
  function ms(fn: () => unknown): number {
    const t = performance.now();
    fn();
    return performance.now() - t;
  }

  it("parseAtxHeading is linear on long whitespace runs", () => {
    expect(ms(() => parseAtxHeading("#" + " ".repeat(65536) + "x"))).toBeLessThan(50);
    expect(ms(() => parseAtxHeading("#" + " ".repeat(65536)))).toBeLessThan(50);
  });

  it("extractHeadingSection is linear on long whitespace runs", () => {
    const raw = "## a" + " ".repeat(65536) + "#\n";
    expect(ms(() => extractHeadingSection(raw, "a"))).toBeLessThan(50);
  });

  it("matchTrailingBlockId is linear on long whitespace runs", () => {
    expect(ms(() => matchTrailingBlockId("a" + " ".repeat(65536) + "^"))).toBeLessThan(50);
  });

  it("parseAtxHeading parity", () => {
    expect(parseAtxHeading("## Title ##")).toEqual({ level: 2, text: "Title" });
    expect(parseAtxHeading("## Title ^abc")?.text).toBe("Title");
    expect(parseAtxHeading("#NoSpace")).toBeNull();
    expect(parseAtxHeading("#\tTab")).toEqual({ level: 1, text: "Tab" });
    expect(parseAtxHeading("####### seven")).toBeNull();
    expect(parseAtxHeading("#")).toBeNull();
    expect(parseAtxHeading("# ")).toBeNull();
    expect(parseAtxHeading("## Title#")?.text).toBe("Title");
    expect(parseAtxHeading("# #")?.text).toBe("#");
    expect(parseAtxHeading("# a #b")?.text).toBe("a #b");
    expect(parseAtxHeading("# Title   ")?.text).toBe("Title");
  });

  it("matchTrailingBlockId parity", () => {
    expect(matchTrailingBlockId("para ^id-1  ")).toEqual({ id: "id-1", before: "para" });
    expect(matchTrailingBlockId("x^id")).toBeNull();
    expect(matchTrailingBlockId("a  ^id")).toEqual({ id: "id", before: "a" });
  });
});

describe("embed expansion budget and token safety (F4)", () => {
  const C_MARKER = "CMARKERLEAFCONTENT";

  it("caps fan-out at 100 resolved embeds per render and shows the limit notice", async () => {
    const cBody = `${C_MARKER} ${"x".repeat(10 * 1024)}`;
    const c = makeNote("C", cBody);
    const b = makeNote("B", Array.from({ length: 20 }, () => "![[C]]").join("\n\n"));
    const a = makeNote("A", Array.from({ length: 20 }, () => "![[B]]").join("\n\n"));
    const index = makeIndex([a, b, c]);

    const start = performance.now();
    const result = await parseNoteMarkdown(a.rawContent, "A", index);
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(2000);
    const resolvedEmbeds =
      result.html.match(/class="obsidian-embed" data-embed-slug=/g)?.length ?? 0;
    // Every resolved note embed (B and C) counts toward the 100 budget:
    // 4 full B copies (4 + 80) + a 5th B (1) whose first 15 C embeds fit.
    expect(resolvedEmbeds).toBe(100);
    expect(result.html.match(new RegExp(C_MARKER, "g"))?.length ?? 0).toBe(95);
    expect(result.html).toContain("Embed limit reached");
    expect(result.html).toContain('<span class="embed-limit">');
  });

  it("charges the byte budget with emitted HTML, not source length", async () => {
    // 2 MB of source that renders to almost nothing (an Obsidian comment):
    // three copies are far below 5 MB of HTML, so none hits the limit.
    const big = makeNote(
      "Big",
      `${C_MARKER}\n\n%%${"y".repeat(2 * 1024 * 1024)}%%`
    );
    const root = makeNote("Root", "![[Big]]\n\n![[Big]]\n\n![[Big]]");
    const index = makeIndex([big, root]);

    const result = await parseNoteMarkdown(root.rawContent, "Root", index);

    expect(result.html.match(new RegExp(C_MARKER, "g"))?.length ?? 0).toBe(3);
    expect(result.html).not.toContain("Embed limit reached");
  });

  it("renders injected token-like text literally without substituting embeds", async () => {
    const injected = makeNote(
      "B",
      "OBSIDIANEMBEDTOKENITEM0END\n\nOBSIDIANEMBEDTOKENITEM1END\n\nOBSIDIANEMBED"
    );
    const root = makeNote("A", "![[B]]\n\n![[B]]");
    const index = makeIndex([injected, root]);

    const result = await parseNoteMarkdown(root.rawContent, "A", index);

    expect(result.html.match(/data-embed-slug="B"/g)?.length ?? 0).toBe(2);
    expect(result.html.match(/OBSIDIANEMBEDTOKENITEM0END/g)?.length ?? 0).toBe(2);
    expect(result.html.match(/OBSIDIANEMBEDTOKENITEM1END/g)?.length ?? 0).toBe(2);
    expect(result.html).not.toContain("embed-limit");

    const direct = await parseNoteMarkdown(
      "Text OBSIDIANEMBEDTOKENITEM0END and OBSIDIANEMBED here.",
      "solo",
      makeIndex([])
    );
    expect(direct.html).toContain(
      "Text OBSIDIANEMBEDTOKENITEM0END and OBSIDIANEMBED here."
    );
    expect(direct.html).not.toContain("obsidian-embed");
  });

  it("charges emitted asset HTML against the byte budget (asset-heavy child)", async () => {
    const assetChild = makeNote(
      "B",
      Array.from({ length: 400 }, () => "![[a.pdf]]").join("\n")
    );
    const root = makeNote(
      "A",
      Array.from({ length: 60 }, () => "![[B]]").join("\n\n")
    );
    const index = makeIndex([assetChild, root], { "a.pdf": "a.pdf" });

    const start = performance.now();
    const result = await parseNoteMarkdown(root.rawContent, "A", index);
    const elapsed = performance.now() - start;

    // Most of the time is the final sanitize pass over ~5 MB of output,
    // which any render reaching the budget pays; size is the real assertion.
    expect(elapsed).toBeLessThan(6000);
    expect(result.html.length).toBeLessThan(5.5 * 1024 * 1024);
    expect(result.html.length).toBeGreaterThan(4 * 1024 * 1024);
    expect(result.html).toContain("Embed limit reached");
  }, 15000);

  it("does not count asset embeds toward the 100-embed limit (galleries)", async () => {
    const gallery = Array.from({ length: 150 }, (_, i) => `![[p${i}.png]]`).join(
      "\n\n"
    );
    const result = await parseNoteMarkdown(gallery, "G", makeIndex([]));

    expect(result.html.match(/<img /g)?.length ?? 0).toBe(150);
    expect(result.html).not.toContain("embed-limit");
  });

  it("slices a repeated missing subpath once instead of per embed", async () => {
    const big = makeNote(
      "Big",
      Array.from({ length: 20000 }, (_, i) => `line ${i} filler text`).join("\n")
    );
    const root = makeNote(
      "Root",
      Array.from({ length: 400 }, () => "![[Big#nope]]").join("\n\n")
    );
    const index = makeIndex([big, root]);

    const start = performance.now();
    const result = await parseNoteMarkdown(root.rawContent, "Root", index);
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(1500);
    expect(result.html).toContain("Section not found");
  });

  it("bounds distinct missing subpaths by the embed budget", async () => {
    const big = makeNote(
      "Big",
      Array.from({ length: 25000 }, (_, i) => `line ${i} filler text`).join("\n")
    );
    const root = makeNote(
      "Root",
      Array.from({ length: 400 }, (_, i) => `![[Big#nope${i}]]`).join("\n\n")
    );
    const index = makeIndex([big, root]);

    const start = performance.now();
    const result = await parseNoteMarkdown(root.rawContent, "Root", index);
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(2000);
    expect(result.html.match(/Section not found/g)?.length ?? 0).toBe(100);
    expect(result.html).toContain("Embed limit reached");
  });

  it("renders a leaf embedded twice both times without limit or cycle wrappers (Review Focus 3)", async () => {
    const leaf = makeNote("B", "Leaf B body text");
    const root = makeNote("A", "First ![[B]]\n\n![[B]]");
    const index = makeIndex([leaf, root]);

    const result = await parseNoteMarkdown(root.rawContent, "A", index);

    expect(result.html.match(/Leaf B body text/g)?.length ?? 0).toBe(2);
    expect(result.html).not.toContain("embed-limit");
    expect(result.html).not.toContain("obsidian-embed-cycle");
    expect(result.html).not.toMatch(/cycle/i);
  });
});

describe("parseNoteMarkdown maxEmbeds option", () => {
  const leaf = makeNote("Leaf", "LEAFMARK");
  const count = (html: string) => html.match(/LEAFMARK/g)?.length ?? 0;

  it("expands all embeds when maxEmbeds is not given", async () => {
    const root = makeNote("Root", Array.from({ length: 20 }, () => "![[Leaf]]").join("\n\n"));
    const result = await parseNoteMarkdown(root.rawContent, "Root", makeIndex([leaf, root]));
    expect(count(result.html)).toBe(20);
  });

  it("renders embeds past maxEmbeds as plain links, counting nested embeds", async () => {
    const mid = makeNote("Mid", "![[Leaf]]\n\n![[Leaf]]\n\n![[Leaf]]");
    const root = makeNote("Root", "![[Mid]]\n\n![[Mid]]\n\n![[Mid]]");
    const result = await parseNoteMarkdown(root.rawContent, "Root", makeIndex([leaf, mid, root]), {
      maxEmbeds: 5,
    });
    // Mid(1) + 3 Leaf(4) + Mid(5) + first Leaf of 2nd Mid is over the cap.
    expect(count(result.html)).toBe(3);
    expect(result.html).toContain('href="/v/demo/notes/Leaf"');
  });
});

describe("pure markdown links", () => {
  it("resolves inline note links including relative paths, fragments, and formatted labels", async () => {
    const home = makeNote("home", "# Home");
    const noteB = makeNote("b", "# My Section\n\nBody ^blk-1");
    const myNote = makeNote("my note", "# My Note");
    const subIndex = makeNote("sub", "# Sub", { filePath: "sub/index.md" });
    const subChild = makeNote("sub/child", "# Sub Child");
    const rootChild = makeNote("child", "# Root Child");
    const index = makeIndex([home, noteB, myNote, subIndex, subChild, rootChild]);

    const result = await parseNoteMarkdown(
      "[Go B](./b.md) and [**Bold** B](b.md#My%20Section) and [Block](b.md#^blk-1)",
      "home",
      index
    );

    expect(result.html).toContain('<a href="/v/demo/notes/b">Go B</a>');
    expect(result.html).toContain(
      '<a href="/v/demo/notes/b#my-section"><strong>Bold</strong> B</a>'
    );
    expect(result.html).toContain(
      '<a href="/v/demo/notes/b#block-blk-1">Block</a>'
    );

    const subResult = await parseNoteMarkdown(
      "[Sub Child](./child.md) and [Parent](../b.md)",
      "sub",
      index
    );
    expect(subResult.html).toContain(
      '<a href="/v/demo/notes/sub/child">Sub Child</a>'
    );
    expect(subResult.html).toContain('<a href="/v/demo/notes/b">Parent</a>');
  });

  it("resolves reference-style links including angle-bracket paths with spaces and titles", async () => {
    const myNote = makeNote("my note", "# My Note");
    const index = makeIndex([myNote]);

    const result = await parseNoteMarkdown(
      [
        "[Ref B][ref]",
        "",
        "[Unresolved Ref][missing]",
        "",
        '[ref]: <./my note.md> "Title"',
        "[missing]: ./nope.md",
      ].join("\n"),
      "home",
      index
    );

    expect(result.html).toContain(
      '<a href="/v/demo/notes/my%20note" title="Title">Ref B</a>'
    );
    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*>Unresolved Ref<\/a>/
    );
    expect(result.html).toContain('aria-disabled="true"');
    expect(result.html).not.toContain("nope.md");
  });

  it("resolves same-note heading and block hashes", async () => {
    const index = makeIndex([makeNote("home", "# My Heading")]);

    const result = await parseNoteMarkdown(
      "[Jump](<#My Heading>) and [Encoded](#My%20Heading) and [Block](#^blk-1)",
      "home",
      index
    );

    expect(result.html).toContain('<a href="#my-heading">Jump</a>');
    expect(result.html).toContain('<a href="#my-heading">Encoded</a>');
    expect(result.html).toContain('<a href="#block-blk-1">Block</a>');
  });

  it("resolves canvas links", async () => {
    const index = makeIndex([], {}, "demo", [makeCanvas("arch.canvas")]);

    const result = await parseNoteMarkdown(
      "[Board](arch.canvas)",
      "home",
      index
    );

    expect(result.html).toContain(
      '<a href="/v/demo/notes/arch.canvas">Board</a>'
    );
  });

  it("resolves asset links with fragments", async () => {
    const index = makeIndex([], {
      "docs/spec.pdf": "docs/spec.pdf",
    });

    const result = await parseNoteMarkdown(
      "[Spec](docs/spec.pdf#page=2)",
      "home",
      index
    );

    expect(result.html).toContain(
      '<a href="/api/v/demo/assets/docs/spec.pdf#page=2">Spec</a>'
    );
  });

  it("renders unresolved notes, missing assets, and root-escaping paths without href", async () => {
    const index = makeIndex([makeNote("existing", "# Existing")]);

    const result = await parseNoteMarkdown(
      "[Missing](missing.md) and [**Bold** Asset](missing.pdf) and [Escape](../../outside.md)",
      "sub/home",
      index
    );

    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*>Missing<\/a>/
    );
    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*><strong>Bold<\/strong> Asset<\/a>/
    );
    expect(result.html).toMatch(
      /<a[^>]*data-unresolved="true"[^>]*>Escape<\/a>/
    );
    expect(result.html).toContain('aria-disabled="true"');
    expect(result.html).not.toContain("href=");
  });

  it("resolves subfolder index.md relative asset links, images, and embeds using note.filePath", async () => {
    const subIndex = makeNote(
      "sub",
      "See [Spec](./spec.pdf), ![Pic](./pic.png), and ![[pic.png]].",
      { filePath: "sub/index.md" }
    );
    const index = makeIndex([subIndex], {
      "spec.pdf": "other/spec.pdf",
      "other/spec.pdf": "other/spec.pdf",
      "sub/spec.pdf": "sub/spec.pdf",
      "pic.png": "other/pic.png",
      "other/pic.png": "other/pic.png",
      "sub/pic.png": "sub/pic.png",
    });

    const result = await parseNoteMarkdown(subIndex.rawContent, "sub", index);

    expect(result.html).toContain(
      '<a href="/api/v/demo/assets/sub/spec.pdf">Spec</a>'
    );
    expect(result.html).toContain(
      '<img src="/api/v/demo/assets/sub/pic.png" alt="Pic" data-zoomable="true">'
    );
    expect(result.html).toContain(
      '<img src="/api/v/demo/assets/sub/pic.png" alt="pic.png" data-zoomable="true">'
    );
    expect(result.html).not.toContain("other/spec.pdf");
    expect(result.html).not.toContain("other/pic.png");
  });

  it("leaves external links unchanged and preserves markdown image rendering", async () => {
    const index = makeIndex([], {
      "img.png": "img.png",
    });

    const result = await parseNoteMarkdown(
      "[Web](https://example.com) and ![Alt](img.png)",
      "home",
      index
    );

    expect(result.html).toContain('<a href="https://example.com">Web</a>');
    expect(result.html).toContain('<img src="/api/v/demo/assets/img.png" alt="Alt" data-zoomable="true">');
  });
});
