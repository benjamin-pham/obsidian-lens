import { describe, expect, it } from "vitest";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import type { ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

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

function makeIndex(
  notes: ObsidianNote[],
  assetsByName: Record<string, string> = {}
): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const note of notes) {
    notesBySlug[note.slug] = note;
  }
  return {
    notesBySlug,
    canvasesBySlug: {},
    tree: [],
    backlinksBySlug: {},
    outgoingLinksBySlug: {},
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName,
  };
}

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

    expect(result.html).toContain('<a href="/notes/existing-note">Display</a>');
    expect(result.html).toContain(
      '<a href="/notes/existing-note">existing-note</a>'
    );
    expect(result.html).toContain(
      '<a href="/notes/concepts/knowledge-graph#architecture">See Arch</a>'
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

  it("rewrites image embeds to /api/assets/* and ignores embeds inside code blocks", async () => {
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

    expect(result.html).toContain('src="/api/assets/photo.png"');
    expect(result.html).toContain('src="/api/assets/assets/diagram.png"');
    expect(result.html).toContain("<code>![[photo.png]]</code>");
    expect(result.html).not.toContain("obsidian-embed");
    expect(result.html.replace(/<[^>]+>/g, "")).toContain("![[child-note]]");
  });

  it("rewrites standard Markdown relative images to /api/assets/* and leaves external/data/asset URLs untouched", async () => {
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

    expect(result.html).toContain('src="/api/assets/assets/diagram.png"');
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

  it("strips inline and multiline %%comments%% outside code without swallowing fences on unclosed %%", async () => {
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
    expect(result.html).toContain("%%literal-fence%%");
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
    expect(result.html).toContain('src="/api/assets/docs/guide.pdf#page=3"');
    expect(result.html).toContain('<video controls preload="metadata" src="/api/assets/media/demo.mp4"');
    expect(result.html).toContain('<audio controls preload="metadata" src="/api/assets/media/voice.mp3"');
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
    expect(sourceResult.html).toContain('href="/notes/target#block-my-block-1"');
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
      '<a href="/notes/Projects/Flow.canvas">My Board</a>'
    );
  });
});
