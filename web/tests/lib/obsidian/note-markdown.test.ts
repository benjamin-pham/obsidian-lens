import { describe, expect, it } from "vitest";
import { buildNoteMarkdown } from "@/lib/obsidian/note-markdown";
import type { HeadingItem } from "@/lib/obsidian/types";

const note = (rawContent: string, frontmatter: Record<string, unknown> = {}) => ({ rawContent, frontmatter });
const h = (id: string, level: number, text = id): HeadingItem => ({ id, level, text });

describe("buildNoteMarkdown – whole note", () => {
  it("prepends public frontmatter as YAML and keeps the body", () => {
    expect(buildNoteMarkdown(note("# A\nbody\n", { title: "T", tags: ["x"] }), [])).toBe(
      "---\ntitle: T\ntags:\n  - x\n---\n# A\nbody\n"
    );
  });
  it("drops draft and _private keys", () => {
    const md = buildNoteMarkdown(note("b", { title: "T", draft: true, _secret: "s" }), [])!;
    expect(md).toContain("title: T");
    expect(md).not.toContain("draft");
    expect(md).not.toContain("_secret");
  });
  it("does not evaluate a ---js block in the note body", () => {
    const body = "---js\nglobalThis.__vstr = 1\n---\nbody";
    const md = buildNoteMarkdown(note(body, { title: "T" }), [])!;
    expect((globalThis as { __vstr?: unknown }).__vstr).toBeUndefined();
    expect(md).toContain(body);
    expect(md.startsWith("---\ntitle: T\n---\n")).toBe(true);
  });
  it("emits no --- block when public frontmatter is empty", () => {
    expect(buildNoteMarkdown(note("body\n", { _x: 1 }), [])).toBe("body\n");
  });
  it("removes HTML comments the view hides, but keeps them inside code", () => {
    const b = "a <!-- inline secret --> b\n\n<!-- block\nsecret -->\n\n```\n<!-- code -->\n```\n\n`<!-- span -->`\n";
    expect(buildNoteMarkdown(note(b), [])).toBe("a  b\n\n\n\n```\n<!-- code -->\n```\n\n`<!-- span -->`\n");
  });
  it("removes HTML comments from a section too", () => {
    expect(buildNoteMarkdown(note("# A\nx<!-- s -->\n"), [h("a", 1)], "a")).toBe("# A\nx\n");
  });
  it("removes %% comments and normalizes CRLF", () => {
    const md = buildNoteMarkdown(note("a\r\n%%hidden%%\r\nb\r\n"), [])!;
    expect(md).not.toMatch(/hidden|\r/);
    expect(md).toContain("a\n");
    expect(md).toContain("b\n");
  });
});

describe("buildNoteMarkdown – section", () => {
  const body = "intro\n# A\na\n## A1\na1\n# B\nb\n";
  const hs = [h("a", 1), h("a1", 2), h("b", 1)];
  it("includes child headings and stops at the same level", () => {
    expect(buildNoteMarkdown(note(body), hs, "a")).toBe("# A\na\n## A1\na1\n");
  });
  it("a child section stops at the next heading of higher level", () => {
    expect(buildNoteMarkdown(note(body), hs, "a1")).toBe("## A1\na1\n");
  });
  it("last section runs to the end", () => {
    expect(buildNoteMarkdown(note(body), hs, "b")).toBe("# B\nb\n");
  });
  it("has no frontmatter", () => {
    expect(buildNoteMarkdown(note(body, { title: "T" }), hs, "b")).toBe("# B\nb\n");
  });
  it("picks duplicate headings by order (x, x-1)", () => {
    expect(buildNoteMarkdown(note("# X\none\n# X\ntwo\n"), [h("x", 1), h("x-1", 1)], "x-1")).toBe("# X\ntwo\n");
  });
  it("ignores # inside fenced code and $$ math", () => {
    const b = "# A\n```\n# not\n```\n$$\n# no\n$$\n# B\nb\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("b", 1)], "b")).toBe("# B\nb\n");
  });
  it("counts a heading inside a callout so later sections stay aligned", () => {
    const b = "# A\n> [!note]\n> ## Inner\n> x\n# B\nb\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("inner", 2), h("b", 1)], "b")).toBe("# B\nb\n");
  });
  it("a heading inside a %% comment does not shift the order", () => {
    expect(buildNoteMarkdown(note("%%\n# Hidden\n%%\n# A\na\n"), [h("a", 1)], "a")).toBe("# A\na\n");
  });
  it("accepts a block-id heading id", () => {
    expect(buildNoteMarkdown(note("# A ^k\na\n"), [h("block-k", 1, "A")], "block-k")).toBe("# A ^k\na\n");
  });
  it("ignores the generated GFM footnotes heading (footnote-label)", () => {
    const b = "# A\na[^1]\n# B\nb\n\n[^1]: note\n";
    const hs = [h("a", 1), h("b", 1), h("footnote-label", 2, "Footnotes")];
    expect(buildNoteMarkdown(note(b), hs, "a")).toBe("# A\na[^1]\n");
    expect(buildNoteMarkdown(note(b), hs, "b")).toBe("# B\nb\n\n[^1]: note\n");
    expect(buildNoteMarkdown(note(b), hs, "footnote-label")).toBeNull();
  });
  it("matches when a real footnote-label heading is followed by the generated one", () => {
    const b = "# Footnote label\na[^1]\n\n[^1]: n\n";
    const hs = [h("footnote-label", 1), h("footnote-label", 2, "Footnotes")];
    expect(buildNoteMarkdown(note(b), hs, "footnote-label")).toBe("# Footnote label\na[^1]\n\n[^1]: n\n");
  });
  it("a section ending before a heading in a callout leaves no stray >", () => {
    const b = "## A\na\n> ## B\n> b\n";
    expect(buildNoteMarkdown(note(b), [h("a", 2), h("b", 2)], "a")).toBe("## A\na\n");
  });
  it("a section starting inside a callout keeps its > prefix", () => {
    const b = "# A\n> [!note]\n> ## Inner\n> x\n\n# B\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("inner", 2), h("b", 1)], "inner")).toBe("> ## Inner\n> x\n");
  });
  it("a real heading whose id is footnote-label still copies", () => {
    const b = "# A\na\n## Footnote label\nf\n";
    expect(buildNoteMarkdown(note(b), [h("a", 1), h("footnote-label", 2)], "footnote-label")).toBe("## Footnote label\nf\n");
  });
  it("returns null for an unknown id", () => {
    expect(buildNoteMarkdown(note(body), hs, "nope")).toBeNull();
  });
  it("returns null when heading levels disagree with the parser", () => {
    expect(buildNoteMarkdown(note(body), [h("a", 2), h("a1", 2), h("b", 1)], "a")).toBeNull();
  });
});
