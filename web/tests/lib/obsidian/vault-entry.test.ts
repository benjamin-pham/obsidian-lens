import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import matterModule from "gray-matter";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  classifyVaultPath,
  compareVaultPaths,
  getParsedMentionInfo,
  parseVaultEntry,
  hasCombiningYpogegrammeni,
  tokenizeForMentions,
  type NoteEntry,
} from "@/lib/obsidian/vault-entry";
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

  it("keeps today's behaviour on malformed YAML: empty frontmatter, raw file as body", () => {
    const raw = "---\ntitle: [unclosed-one\n---\nbody";
    const entry = parseVaultEntry("bad.md", raw) as NoteEntry;
    expect(entry.kind).toBe("note");
    expect(entry.note.frontmatter).toEqual({});
    expect(entry.note.rawContent).toBe(raw);
    expect(entry.note.title).toBe("bad");
  });

  it("gives the same malformed-YAML result on repeated parses of one string", () => {
    const raw = "---\ntitle: [unclosed-two\n---\nbody";
    for (let i = 0; i < 2; i++) {
      const entry = parseVaultEntry("twice.md", raw) as NoteEntry;
      expect(entry.note.frontmatter).toEqual({});
      expect(entry.note.rawContent).toBe(raw);
    }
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
  it("does not throw and includes the note", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-bad-yaml-"));
    try {
      fs.writeFileSync(path.join(dir, "bad.md"), "---\ntitle: [unclosed-three\n---\nbody");
      const index = await buildVaultIndex(dir);
      expect(index.notesBySlug["bad"]).toBeDefined();
      expect(index.notesBySlug["bad"].frontmatter).toEqual({});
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
