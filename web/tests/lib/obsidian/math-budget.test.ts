import { describe, expect, it } from "vitest";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import type { VaultIndex } from "@/lib/obsidian/types";

const emptyIndex: VaultIndex = {
  notesBySlug: {},
  canvasesBySlug: {},
  tree: [],
  backlinksBySlug: {},
  outgoingLinksBySlug: {},
  tagTree: [],
  graph: { nodes: [], links: [] },
  assetsByName: {},
  publishedAssets: new Map<string, string>(),
  vault: "demo",
};

const render = async (md: string) => (await parseNoteMarkdown(md, "", emptyIndex)).html;
const count = (html: string, needle: string) => html.split(needle).length - 1;

// Audit payload: one macro with a 100-char body, referenced 500 times (1112 bytes, display math).
function macroBomb(): string {
  return "$$\\def\\a{" + "x".repeat(100) + "}" + "\\a".repeat(500) + "$$";
}

describe("math budget", () => {
  it("macro bomb (100,500) finishes under 300 ms and is not typeset", async () => {
    // Warm-up: the first render pays one-off highlighter/KaTeX initialisation.
    await render("warm-up\n\n```\ncode\n```\n\n$x$");
    const start = performance.now();
    const html = await render(macroBomb());
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(300);
    expect(html).not.toContain('class="katex"');
  }, 15_000);

  it("\\newcommand inside a ```math fence is not typeset", async () => {
    const html = await render("```math\n\\newcommand{\\foo}{x}\\foo\n```");
    expect(html).not.toContain("katex");
  });

  it("plain math is unchanged", async () => {
    const html = await render("$a^2$");
    expect(html).toContain("katex");
  });

  it("exactly 300 math nodes are all typeset; the 301st is code", async () => {
    const mk = (n: number) =>
      Array.from({ length: n }, (_, i) => `$x_{${i}}$`).join("\n\n");
    const h300 = await render(mk(300));
    expect(count(h300, 'class="katex"')).toBe(300);
    const h301 = await render(mk(301));
    expect(count(h301, 'class="katex"')).toBe(300);
    expect(h301).toContain("<code>");
  });

  it("a block longer than 2000 chars is shown as code", async () => {
    const html = await render(`$$${"x+".repeat(1100)}x$$`);
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("<code");
  });
});
