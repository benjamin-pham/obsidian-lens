import { describe, expect, it } from "vitest";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import { sanitizeRenderedHtml } from "@/lib/obsidian/sanitize";
import type { ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

function makeNote(slug: string, rawContent: string): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title: slug,
    tags: [],
    aliases: [],
    rawContent,
    excerpt: "",
    frontmatter: {},
    wordCount: 0,
    charCount: 0,
  };
}

function makeIndex(notes: ObsidianNote[]): VaultIndex {
  return {
    notesBySlug: Object.fromEntries(notes.map((n) => [n.slug, n])),
    canvasesBySlug: {},
    tree: [],
    backlinksBySlug: {},
    outgoingLinksBySlug: {},
    tagTree: [],
    graph: { nodes: [], links: [] },
    assetsByName: { "doc.pdf": "doc.pdf" },
  };
}

async function render(markdown: string, notes: ObsidianNote[] = []) {
  const { html } = await parseNoteMarkdown(markdown, "home", makeIndex(notes));
  return html;
}

describe("note HTML sanitization", () => {
  it("removes script elements and their contents", async () => {
    const html = await render("Hello\n\n<script>alert('x')</script>\n\nAfter");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain("alert(");
    expect(html).toContain("After");
  });

  it("strips inline event handlers", async () => {
    const html = await render('<img src="x.png" onerror="alert(1)"> <div onclick="alert(2)">d</div>');
    expect(html).not.toMatch(/onerror|onclick/i);
    expect(html).toContain("<img");
  });

  it("drops javascript: URLs from markdown and raw links", async () => {
    const html = await render('[a](javascript:alert(1)) <a href="JaVaScRiPt:alert(2)">b</a>');
    expect(html).not.toMatch(/javascript:/i);
  });

  it("removes style, object, embed, form, base and meta elements", async () => {
    const html = await render(
      '<style>body{display:none}</style><object data="x"></object><embed src="x"><form action="/x"><input name="q"></form><base href="https://evil"><meta http-equiv="refresh" content="0;url=https://evil">'
    );
    expect(html).not.toMatch(/<(style|object|embed|form|base|meta)\b/i);
    expect(html).not.toContain("display:none");
  });

  it("drops iframes that are not https or same-origin", async () => {
    const html = await render(
      '<iframe src="http://insecure.example/x"></iframe><iframe src="data:text/html,<script>alert(1)</script>"></iframe><iframe src="javascript:alert(1)"></iframe>'
    );
    expect(html).not.toMatch(/<iframe/i);
  });

  it("allows data:image URLs only on img elements", async () => {
    const html = await render(
      '<img src="data:image/png;base64,AAAA"> <video src="data:video/mp4;base64,AAAA"></video> <img src="data:text/html;base64,PHNjcmlwdD4=">'
    );
    expect(html).toContain('<img src="data:image/png;base64,AAAA">');
    expect(html).not.toContain("data:video");
    expect(html).not.toContain("data:text/html");
  });

  it("sanitizes HTML coming from embedded notes", async () => {
    const html = await render("![[evil]]", [
      makeNote("evil", '<img src="x" onerror="alert(1)"><script>alert(2)</script>'),
    ]);
    expect(html).not.toMatch(/onerror|<script/i);
    expect(html).toContain("obsidian-embed");
  });

  it("keeps Obsidian-supported HTML and generated markup", async () => {
    const html = await render(
      [
        "# Title ^blk",
        "",
        "#tag ==hi== $x^2$",
        "",
        "> [!tip]- Folded",
        "> body",
        "",
        "```ts",
        "const a = 1;",
        "```",
        "",
        "![[doc.pdf]]",
        "",
        '<details open><summary>S</summary><kbd>K</kbd> <mark>m</mark> H<sub>2</sub>O x<sup>2</sup> <u>u</u></details>',
        "",
        '<iframe src="https://www.youtube.com/embed/abc" width="560" height="315" allowfullscreen></iframe>',
        "",
        '<video src="https://example.com/v.mp4" controls></video> <span style="color: red" data-x="1">red</span>',
      ].join("\n")
    );

    expect(html).toContain('id="block-blk"');
    expect(html).toContain('class="obsidian-inline-tag" data-tag="tag"');
    expect(html).toContain('<mark class="obsidian-highlight">hi</mark>');
    expect(html).toMatch(/<math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML"/);
    expect(html).toMatch(/<details class="callout-tip"[^>]*data-callout="tip"/);
    expect(html).toMatch(/<svg[^>]*viewBox="0 0 24 24"/);
    expect(html).toContain("--shiki-light:");
    expect(html).toContain('<iframe src="/api/assets/doc.pdf"');
    expect(html).toContain('<iframe src="https://www.youtube.com/embed/abc"');
    expect(html).toContain("allowfullscreen");
    expect(html).toMatch(/<details open><summary>S<\/summary><kbd>K<\/kbd>/);
    expect(html).toContain('<video src="https://example.com/v.mp4" controls>');
    expect(html).toContain('<span style="color: red" data-x="1">red</span>');
  });

  it("keeps footnote ids and links intact", async () => {
    const html = await render("Ref[^1]\n\n[^1]: Note.");
    expect(html).toContain('href="#user-content-fn-1"');
    expect(html).toContain('id="user-content-fn-1"');
  });
});

describe("sanitizeRenderedHtml", () => {
  it("is idempotent", () => {
    const once = sanitizeRenderedHtml('<p onclick="x">a <b>b</b></p><script>1</script>');
    expect(sanitizeRenderedHtml(once)).toBe(once);
  });
});
