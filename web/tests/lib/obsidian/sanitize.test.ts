import { describe, expect, it } from "vitest";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import { parseFragment } from "parse5";
import { isAllowedIframeSrc, sanitizeRenderedHtml } from "@/lib/obsidian/sanitize";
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
    publishedAssets: new Map<string, string>(),
    vault: "demo",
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
    expect(html).toContain('<iframe src="/api/v/demo/assets/doc.pdf"');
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

type P5Node = { nodeName: string; attrs?: { name: string }[]; childNodes?: P5Node[]; content?: P5Node };

function walk(node: P5Node, fn: (n: P5Node) => void) {
  fn(node);
  for (const c of node.childNodes ?? []) walk(c, fn);
  if (node.content) walk(node.content, fn);
}

describe("F2 hardening", () => {
  it("does not let MathML/iframe text re-parse into script or handlers", () => {
    const out = sanitizeRenderedHtml(
      '<div><math><iframe src="https://example.com/">&lt;img src=x onerror=globalThis.__pwn=1&gt;</iframe></math></div>'
    );
    const tree = parseFragment(out) as unknown as P5Node;
    walk(tree, (n) => {
      expect(n.nodeName).not.toBe("script");
      for (const a of n.attrs ?? []) expect(a.name.startsWith("on")).toBe(false);
      if (n.nodeName === "iframe") expect(n.childNodes ?? []).toHaveLength(0);
    });
    expect(out).not.toContain("onerror");
  });

  it("validates iframe src strictly", () => {
    for (const bad of ["/\\evil.com", "//evil.com", "/\tx", "/x\u0000", "https://a b", "javascript:x"]) {
      expect(isAllowedIframeSrc(bad), JSON.stringify(bad)).toBe(false);
    }
    expect(isAllowedIframeSrc("https://www.youtube.com/embed/x")).toBe(true);
    expect(isAllowedIframeSrc("/api/assets/a.pdf")).toBe(true);
  });

  it("forces allow, referrerpolicy and sandbox on iframes", () => {
    const https = sanitizeRenderedHtml(
      '<iframe src="https://www.youtube.com/embed/x" allow="camera; microphone" referrerpolicy="unsafe-url" sandbox="allow-top-navigation"></iframe>'
    );
    expect(https).toContain('allow="fullscreen; picture-in-picture"');
    expect(https).toContain('referrerpolicy="no-referrer"');
    expect(https).toContain('sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"');
    expect(https).not.toContain("camera");
    expect(https).not.toContain("unsafe-url");
    const local = sanitizeRenderedHtml('<iframe src="/notes/a"></iframe>');
    expect(local).toContain('sandbox="allow-scripts allow-popups allow-presentation"');
  });

  it("leaves same-origin /api/assets PDF iframes unsandboxed (Chromium PDF viewer)", () => {
    for (const src of [
      "/api/v/demo/assets/a.pdf",
      "/api/v/demo/assets/docs/Guide.PDF",
      "/api/v/demo/assets/docs/guide.pdf#page=3",
      "/api/v/demo/assets/my%20doc.pdf?x=1",
      "/api/v/D%E1%BB%B1/assets/a.PDF?x",
    ]) {
      const html = sanitizeRenderedHtml(`<iframe src="${src}" sandbox="allow-top-navigation"></iframe>`);
      expect(html, src).toContain("<iframe");
      expect(html, src).not.toContain("sandbox");
      expect(html, src).toContain('referrerpolicy="no-referrer"');
    }
  });

  it("keeps the local sandbox on non-PDF or non-asset same-origin iframes", () => {
    for (const src of [
      "/api/v/demo/assets/a.png",
      "/api/v/demo/assets/a.pdf.html",
      "/api/v/demo/assets/x.html#a.pdf",
      "/api/v/demo/assets/x.html?f=a.pdf",
      "/notes/a.pdf",
      "/api/search?q=a.pdf",
      "/api/v/demo/assets/../notes/a.pdf",
      "/api/v/demo/assets/%2e%2e/notes/a.pdf",
      "/api/v/demo/assets/./a.pdf",
      "/api/v/demo/assets//a.pdf",
      "/API/v/demo/assets/a.pdf",
      "/api/assets/a.pdf",
      "/api/v/../assets/a.pdf",
      "/api/v/%2E%2E/assets/a.pdf",
      "/api/v//assets/a.pdf",
      "/api/v/demo/notes/a.pdf",
    ]) {
      const html = sanitizeRenderedHtml(`<iframe src="${src}"></iframe>`);
      expect(html, src).toContain('sandbox="allow-scripts allow-popups allow-presentation"');
    }
    const https = sanitizeRenderedHtml('<iframe src="https://example.com/a.pdf"></iframe>');
    expect(https).toContain('sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"');
  });

  it("does not sandbox the Markdown PDF embed", () => {
    const html = sanitizeRenderedHtml(
      '<div class="obsidian-media-embed obsidian-pdf-embed"><iframe src="/api/v/demo/assets/docs/guide.pdf#page=3" title="guide" loading="lazy"></iframe></div>'
    );
    expect(html).toContain('src="/api/v/demo/assets/docs/guide.pdf#page=3"');
    expect(html).not.toContain("sandbox");
  });

  it("clobbers name but keeps id", () => {
    expect(sanitizeRenderedHtml('<a name="getElementById">x</a>')).toContain('name="user-content-getElementById"');
    expect(sanitizeRenderedHtml('<h2 id="x">h</h2>')).toContain('id="x"');
  });
  it("forces noopener noreferrer on target links and drops a bare opener token", () => {
    const out = sanitizeRenderedHtml('<a href="https://x" target="_blank" rel="opener">x</a>');
    const rel = /rel="([^"]*)"/.exec(out)?.[1].split(/\s+/) ?? [];
    expect(rel).toContain("noopener");
    expect(rel).toContain("noreferrer");
    expect(rel).not.toContain("opener");
  });
});
