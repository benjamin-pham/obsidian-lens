import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import matterModule from "gray-matter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyVaultPath,
  compareVaultPaths,
  getParsedMentionInfo,
  parseVaultEntry,
  hasCombiningYpogegrammeni,
  tokenizeForMentions,
  type NoteEntry,
} from "@/lib/obsidian/vault-entry";
import { extractLinksFromMarkdown } from "@/lib/obsidian/vault-text";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { writeRichVault } from "./fixtures/rich-vault";

// gray-matter's typings omit the cache helpers.
const matter = matterModule as typeof matterModule & {
  cache: Record<string, unknown>;
  clearCache(): void;
};

const GOLDEN = JSON.parse(
  fs.readFileSync(path.join(__dirname, "__golden__", "rich-vault.json"), "utf8")
);

function readRich(rel: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-entry-rich-"));
  try {
    writeRichVault(dir);
    return fs.readFileSync(path.join(dir, rel), "utf8");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("classifyVaultPath", () => {
  it("classifies case-insensitively", () => {
    expect(classifyVaultPath("a/b.md")).toBe("note");
    expect(classifyVaultPath("a/B.MD")).toBe("note");
    expect(classifyVaultPath("x.Canvas")).toBe("canvas");
    expect(classifyVaultPath("img/p.png")).toBe("asset");
  });
});

describe("parseVaultEntry", () => {
  beforeEach(() => {
    matter.clearCache();
  });

  it("builds the same note as the golden fixture (aliases, tags merge)", () => {
    const rel = "people/nguyen-van-a.md";
    const entry = parseVaultEntry(rel, readRich(rel)) as NoteEntry;
    expect(entry.kind).toBe("note");
    expect(JSON.parse(JSON.stringify(entry.note))).toEqual(
      GOLDEN.notesBySlug["people/nguyen-van-a"]
    );
    expect(entry.note.tags).toEqual([
      "people/team/backend",
      "vault",
      "work/project/alpha",
    ]);
    expect(entry.note.aliases).toEqual(["Anh Ba", "Trần Đại Nghĩa"]);
  });

  it("uses the folder slug for a subfolder index note", () => {
    const rel = "projects/index.md";
    const entry = parseVaultEntry(rel, readRich(rel)) as NoteEntry;
    expect(entry.note.slug).toBe("projects");
    expect(JSON.parse(JSON.stringify(entry.note))).toEqual(
      GOLDEN.notesBySlug["projects"]
    );
    expect(entry.links.map((l) => l.target)).toEqual(["alpha", "projects/beta"]);
  });

  it("populates description, excerpt and counts", () => {
    const entry = parseVaultEntry(
      "n.md",
      "---\ndescription: ' Hello '\n---\n# T\n\nBody words here.\n"
    ) as NoteEntry;
    expect(entry.note.description).toBe("Hello");
    expect(entry.note.excerpt).toBe("T Body words here.");
    expect(entry.note.wordCount).toBe(4);
  });

  it("returns null for draft notes", () => {
    expect(parseVaultEntry("d.md", "---\ndraft: true\n---\nx")).toBeNull();
  });

  it("does not extract links from %% comments (F8)", () => {
    const entry = parseVaultEntry(
      "c.md",
      "%% [[Hidden]] [md-hidden](secret.md) %%\n[[Shown]] and [md-shown](visible.md)\n"
    ) as NoteEntry;
    expect(entry.links).toEqual([
      { target: "Shown", lineText: "[[Shown]] and [md-shown](visible.md)", kind: "wikilink" },
      { target: "visible.md", lineText: "[[Shown]] and [md-shown](visible.md)", kind: "markdown" },
    ]);
  });

  it("skips notes with malformed YAML and warns once per path", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const raw = "---\ntitle: [unclosed\n---\nbody";
      expect(parseVaultEntry("a.md", raw)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        "[vault] skipping note with invalid frontmatter: a.md"
      );
      expect(parseVaultEntry("a.md", raw)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it("warns again after a note is fixed and then broken again (F9)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const broken = "---\ntitle: [unclosed\n---\nbody";
      const msg = "[vault] skipping note with invalid frontmatter: t1.md";
      expect(parseVaultEntry("t1.md", broken)).toBeNull();
      expect(parseVaultEntry("t1.md", broken)).toBeNull();
      expect(warn.mock.calls.filter((c) => c[0] === msg)).toHaveLength(1);
      expect(parseVaultEntry("t1.md", "---\ntitle: ok\n---\nbody")).not.toBeNull();
      expect(parseVaultEntry("t1.md", broken)).toBeNull();
      expect(warn.mock.calls.filter((c) => c[0] === msg)).toHaveLength(2);
      // A fixed note that is a draft also parsed successfully.
      expect(parseVaultEntry("t1.md", "---\ndraft: true\n---\nbody")).toBeNull();
      expect(parseVaultEntry("t1.md", broken)).toBeNull();
      expect(warn.mock.calls.filter((c) => c[0] === msg)).toHaveLength(3);
    } finally {
      warn.mockRestore();
    }
  });

  it.each(["js", "javascript", "coffee", "cson", "toml"])(
    "rejects ---%s frontmatter without evaluating it",
    (lang) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const g = globalThis as Record<string, unknown>;
        delete g.__pwn;
        const raw = `---${lang}\n{draft:false, x: (()=>{globalThis.__pwn=1;return 1})()}\n---\nbody`;
        expect(parseVaultEntry(`eng-${lang}.md`, raw)).toBeNull();
        expect(g.__pwn).toBeUndefined();
      } finally {
        warn.mockRestore();
      }
    }
  );

  it.each([
    ["Draft: true", "---\nDraft: true\n---\nx"],
    ['DRAFT: "TRUE"', '---\nDRAFT: "TRUE"\n---\nx'],
    ['draft: " true "', '---\ndraft: " true "\n---\nx'],
  ])("treats %s as a draft", (_l, raw) => {
    expect(parseVaultEntry("dr.md", raw)).toBeNull();
  });

  it("keeps notes with draft: false or draft: no", () => {
    expect(parseVaultEntry("n1.md", "---\ndraft: false\n---\nx")).not.toBeNull();
    expect(parseVaultEntry("n2.md", "---\ndraft: no\n---\nx")).not.toBeNull();
  });

  it("hides draft and underscore keys from public frontmatter", () => {
    const entry = parseVaultEntry(
      "pf.md",
      "---\ntitle: T\ndraft: false\n_secret: 1\nDraft2: 1\n---\nx"
    ) as NoteEntry;
    expect(Object.keys(entry.note.frontmatter).sort()).toEqual(["Draft2", "title"]);
  });

  it("still parses empty, explicit-yaml and absent frontmatter", () => {
    expect(parseVaultEntry("e1.md", "---\n---\nbody")).not.toBeNull();
    expect(parseVaultEntry("e2.md", "---yaml\ntitle: A\n---\nb")).not.toBeNull();
    expect(parseVaultEntry("e3.md", "no frontmatter")).not.toBeNull();
  });

  it("does not populate the gray-matter cache", () => {
    matter.clearCache();
    parseVaultEntry("cache-a.md", "---\ntitle: ok-cache\n---\nbody");
    parseVaultEntry("cache-b.md", "---\ntitle: [unclosed-four\n---\nbody");
    expect(Object.keys(matter.cache)).toEqual([]);
  });

  it("produces a canvas entry with .canvas stripped from the title", () => {
    const entry = parseVaultEntry("boards/My Board.canvas", '{"nodes":[]}');
    expect(entry).toEqual({
      kind: "canvas",
      relPath: "boards/My Board.canvas",
      canvas: {
        slug: "boards/My Board.canvas",
        filePath: "boards/My Board.canvas",
        title: "My Board",
        rawJson: '{"nodes":[]}',
      },
    });
  });

  it("returns an asset entry for other files", () => {
    expect(parseVaultEntry("img/a.png", null)).toEqual({
      kind: "asset",
      relPath: "img/a.png",
    });
  });

  it("builds mentionTokens from unlinked search lines only", () => {
    const entry = parseVaultEntry(
      "m.md",
      "Hệ thống chạy.\n\n[[Linked Page]] và `code` Xin_chào\n```\nfenced secret\n```\n"
    ) as NoteEntry;
    expect(entry.mentionTokens.has("hệ")).toBe(true);
    expect(entry.mentionTokens.has("xin_chào")).toBe(true);
    expect(entry.mentionTokens.has("linked")).toBe(false);
    expect(entry.mentionTokens.has("code")).toBe(false);
    expect(entry.mentionTokens.has("fenced")).toBe(false);
  });

  it("registers the entry's mention tokens on its note object for reuse", () => {
    const entry = parseVaultEntry("u.md", "Plain text with α\u0345 inside") as NoteEntry;
    const info = getParsedMentionInfo(entry.note);
    expect(info?.tokens).toBe(entry.mentionTokens);
    expect(info?.hasU0345).toBe(true);
    const plain = parseVaultEntry("p.md", "Plain text") as NoteEntry;
    expect(getParsedMentionInfo(plain.note)?.hasU0345).toBe(false);
    // A structurally equal but foreign note object has no parse-time info.
    expect(getParsedMentionInfo({ ...plain.note })).toBeUndefined();
  });

  it("extracts inline and reference markdown links alongside wikilinks", () => {
    const entry = parseVaultEntry(
      "mix.md",
      [
        "See [Label](sub/note.md), [Spaced](<sub/my note.md> \"title\"), and [Sec](note#sec).",
        "Ref [Full][my ref] and [Collapsed][] and [[WikiTarget]].",
        "",
        "[MY   REF]: <folder/ref target.md> \"Title\"",
        "[collapsed]: collapsed.md",
        "[unused]: unused.md",
        "[^fn]: footnote.md",
      ].join("\n")
    ) as NoteEntry;

    expect(entry.links).toEqual([
      {
        target: "sub/note.md",
        lineText: 'See [Label](sub/note.md), [Spaced](<sub/my note.md> "title"), and [Sec](note#sec).',
        kind: "markdown",
      },
      {
        target: "sub/my note.md",
        lineText: 'See [Label](sub/note.md), [Spaced](<sub/my note.md> "title"), and [Sec](note#sec).',
        kind: "markdown",
      },
      {
        target: "note#sec",
        lineText: 'See [Label](sub/note.md), [Spaced](<sub/my note.md> "title"), and [Sec](note#sec).',
        kind: "markdown",
      },
      {
        target: "folder/ref target.md",
        lineText: "Ref [Full][my ref] and [Collapsed][] and [[WikiTarget]].",
        kind: "markdown",
      },
      {
        target: "collapsed.md",
        lineText: "Ref [Full][my ref] and [Collapsed][] and [[WikiTarget]].",
        kind: "markdown",
      },
      {
        target: "WikiTarget",
        lineText: "Ref [Full][my ref] and [Collapsed][] and [[WikiTarget]].",
        kind: "wikilink",
      },
    ]);
  });
});

describe("extractLinksFromMarkdown", () => {
  it("extracts inline markdown links and wikilinks with kind tags", () => {
    const links = extractLinksFromMarkdown(
      [
        "Inline [A](sub/note.md), [B](<sub/my note.md> 'title'), [C](note#sec), and [[Wiki|Alias]].",
        "Wrapped image link: [![Alt](img.png)](linked.md).",
      ].join("\n")
    );
    expect(links).toEqual([
      {
        target: "sub/note.md",
        lineText: "Inline [A](sub/note.md), [B](<sub/my note.md> 'title'), [C](note#sec), and [[Wiki|Alias]].",
        kind: "markdown",
      },
      {
        target: "sub/my note.md",
        lineText: "Inline [A](sub/note.md), [B](<sub/my note.md> 'title'), [C](note#sec), and [[Wiki|Alias]].",
        kind: "markdown",
      },
      {
        target: "note#sec",
        lineText: "Inline [A](sub/note.md), [B](<sub/my note.md> 'title'), [C](note#sec), and [[Wiki|Alias]].",
        kind: "markdown",
      },
      {
        target: "Wiki|Alias",
        lineText: "Inline [A](sub/note.md), [B](<sub/my note.md> 'title'), [C](note#sec), and [[Wiki|Alias]].",
        kind: "wikilink",
      },
      {
        target: "linked.md",
        lineText: "Wrapped image link: [![Alt](img.png)](linked.md).",
        kind: "markdown",
      },
    ]);
  });

  it("extracts reference-style links only when defined and ignores footnotes/unused defs", () => {
    const links = extractLinksFromMarkdown(
      [
        "Use [text][ref1], [ref2][], [Missing][undef], [Footnote][fn], and [^fn].",
        "Image ref ![alt][ref1] and ![ref2][] must be ignored.",
        "",
        "[ref1]: first.md",
        "[ref1]: second.md",
        "[ref2]: <dir/second note.md> \"Title\"",
        "[unused]: never-used.md",
        "[^fn]: footnote-note.md",
      ].join("\n")
    );
    expect(links).toEqual([
      {
        target: "first.md",
        lineText: "Use [text][ref1], [ref2][], [Missing][undef], [Footnote][fn], and [^fn].",
        kind: "markdown",
      },
      {
        target: "dir/second note.md",
        lineText: "Use [text][ref1], [ref2][], [Missing][undef], [Footnote][fn], and [^fn].",
        kind: "markdown",
      },
    ]);
  });

  it("ignores images, external URLs, hashes, and links inside code", () => {
    const links = extractLinksFromMarkdown(
      [
        "![alt](img.png) and [web](https://example.com) and [mail](mailto:a@b.com) and [proto](//cdn.example.com/a.md) and [sec](#heading).",
        "Inline code `[in-code](a.md)` and `[[wiki-code]]`.",
        "",
        "    [indented](code.md)",
        "    [[indented-wiki]]",
        "",
        "```md",
        "[fenced](fence.md)",
        "[[fenced-wiki]]",
        "```",
        "",
        "- list item",
        "    - [nested-list](nested.md)",
      ].join("\n")
    );
    expect(links).toEqual([
      {
        target: "nested.md",
        lineText: "- [nested-list](nested.md)",
        kind: "markdown",
      },
    ]);
  });
});

describe("tokenizeForMentions", () => {
  it("lowercases and splits on non-word characters", () => {
    expect(tokenizeForMentions("Hệ thống, AI_v2!")).toEqual(
      new Set(["hệ", "thống", "ai_v2"])
    );
  });

  it("folds like the iu regex: long s ~ s, sigma forms, sharp s", () => {
    expect(tokenizeForMentions("ſun")).toEqual(tokenizeForMentions("SUN"));
    expect(tokenizeForMentions("ΑΣ")).toEqual(tokenizeForMentions("ας"));
    expect(tokenizeForMentions("ας")).toEqual(tokenizeForMentions("ασ"));
    expect(tokenizeForMentions("ẞ")).toEqual(tokenizeForMentions("ß"));
  });

  it("flags U+0345", () => {
    expect(hasCombiningYpogegrammeni("a\u0345")).toBe(true);
    expect(hasCombiningYpogegrammeni("abc")).toBe(false);
  });
});

describe("buildVaultIndex with malformed YAML", () => {
  it("does not throw and skips the note", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-bad-yaml-"));
    try {
      fs.writeFileSync(path.join(dir, "bad.md"), "---\ntitle: [unclosed-three\n---\nbody");
      const index = await buildVaultIndex(dir);
      expect(index.notesBySlug["bad"]).toBeUndefined();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("compareVaultPaths", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-order-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("sorts like the depth-first scan", async () => {
    const files = ["a/b.md", "a-c.md", "a.md", "A/z.md", "b.md"];
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), `# ${f}\n`);
    }
    const index = await buildVaultIndex(dir);
    const scanOrder = Object.values(index.notesBySlug).map((n) => n.filePath);
    expect(scanOrder).toHaveLength(files.length);
    expect([...files].sort(compareVaultPaths)).toEqual(scanOrder);
    expect([...files].reverse().sort(compareVaultPaths)).toEqual(scanOrder);
  });
});
