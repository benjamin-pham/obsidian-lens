import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { computeUnlinkedMentions } from "@/lib/obsidian/unlinked-mentions";
import type {
  ObsidianNote,
  UnlinkedMentionItem,
  VaultIndex,
} from "@/lib/obsidian/types";
import {
  escapeRegExp,
  extractUnlinkedSearchLines,
  stripMarkdownForExcerpt,
} from "@/lib/obsidian/vault-text";
import { parseVaultEntry, tokenizeForMentions, type VaultEntry } from "@/lib/obsidian/vault-entry";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { writeRichVault } from "./fixtures/rich-vault";

vi.mock("@/lib/obsidian/vault-entry", async (orig) => {
  const actual = await orig<typeof import("@/lib/obsidian/vault-entry")>();
  return { ...actual, tokenizeForMentions: vi.fn(actual.tokenizeForMentions) };
});
vi.mock("@/lib/obsidian/vault-text", async (orig) => {
  const actual = await orig<typeof import("@/lib/obsidian/vault-text")>();
  return {
    ...actual,
    extractUnlinkedSearchLines: vi.fn(actual.extractUnlinkedSearchLines),
  };
});

const GOLDEN_PATH = path.join(__dirname, "__golden__", "rich-vault.json");

function makeNote(
  slug: string,
  rawContent: string,
  overrides: Partial<ObsidianNote> = {}
): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title: overrides.title ?? slug,
    tags: [],
    aliases: overrides.aliases ?? [],
    rawContent,
    excerpt: "",
    frontmatter: {},
    wordCount: 1,
    charCount: 1,
    ...overrides,
  };
}

function makeIndex(notes: ObsidianNote[]): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const n of notes) notesBySlug[n.slug] = n;
  return {
    notesBySlug,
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
}

/** Verbatim copy of the legacy O(N^2) block from buildVaultIndex. */
function legacyUnlinkedMentions(index: VaultIndex): Record<string, UnlinkedMentionItem[]> {
  const unlinkedMentionsBySlug: Record<string, UnlinkedMentionItem[]> = {};
  const sortedNotes = Object.values(index.notesBySlug).sort((a, b) =>
    a.slug.localeCompare(b.slug)
  );
  const cleanLinesBySlug = new Map<string, string[]>();
  for (const sourceNote of sortedNotes) {
    cleanLinesBySlug.set(
      sourceNote.slug,
      extractUnlinkedSearchLines(sourceNote.rawContent)
    );
  }

  for (const targetNote of sortedNotes) {
    const candidateTerms = Array.from(
      new Set(
        [targetNote.title, ...targetNote.aliases]
          .map((t) => t.trim())
          .filter((t) => t.length >= 3)
      )
    ).sort((a, b) => b.length - a.length);

    if (candidateTerms.length === 0) {
      continue;
    }

    const termPatterns = candidateTerms.map((term) => ({
      term,
      regex: new RegExp(
        `(^|[^\\p{L}\\p{N}_])(${escapeRegExp(term)})(?=$|[^\\p{L}\\p{N}_])`,
        "iu"
      ),
    }));

    const mentions: UnlinkedMentionItem[] = [];
    for (const sourceNote of sortedNotes) {
      if (sourceNote.slug === targetNote.slug) {
        continue;
      }

      const lines = cleanLinesBySlug.get(sourceNote.slug) ?? [];
      let countForPair = 0;
      for (const line of lines) {
        if (countForPair >= 3) break;
        for (const { regex } of termPatterns) {
          const match = regex.exec(line);
          if (match) {
            mentions.push({
              sourceSlug: sourceNote.slug,
              sourceTitle: sourceNote.title,
              matchedTerm: match[2],
              excerpt: stripMarkdownForExcerpt(line),
            });
            countForPair++;
            break;
          }
        }
      }
    }

    if (mentions.length > 0) {
      unlinkedMentionsBySlug[targetNote.slug] = mentions;
    }
  }
  return unlinkedMentionsBySlug;
}

describe("computeUnlinkedMentions", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mentions-"));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("equals the golden mentions and the legacy block for every rich-vault slug", async () => {
    writeRichVault(tmpDir);
    const index = await buildVaultIndex(tmpDir);
    const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, "utf8")).mentions as Record<
      string,
      unknown
    >;
    const legacy = legacyUnlinkedMentions(index);
    const slugs = Object.keys(index.notesBySlug);
    expect(slugs.length).toBeGreaterThan(3);
    for (const slug of slugs) {
      const actual = computeUnlinkedMentions(index, slug);
      expect(actual, `golden ${slug}`).toEqual(golden[slug] ?? []);
      expect(actual, `legacy ${slug}`).toEqual(legacy[slug] ?? []);
    }
  });

  it("finds multi-word aliases, Vietnamese titles, and ignores links/code/fences", () => {
    const index = makeIndex([
      makeNote("kg", "x", { title: "Graph", aliases: ["Knowledge Graph"] }),
      makeNote("vn", "x", { title: "Hệ thống" }),
      makeNote(
        "src",
        [
          "We built a knowledge graph today.",
          "Linked [[Hệ thống]] and `Hệ thống` here.",
          "```",
          "Hệ thống in fence",
          "```",
          "Còn hệ thống cũ thì sao.",
        ].join("\n")
      ),
    ]);
    const kg = computeUnlinkedMentions(index, "kg");
    expect(kg.map((m) => m.sourceSlug)).toEqual(["src"]);
    expect(kg[0].matchedTerm).toBe("knowledge graph");
    const vn = computeUnlinkedMentions(index, "vn");
    expect(vn).toHaveLength(1);
    expect(vn[0].excerpt).toBe("Còn hệ thống cũ thì sao.");
  });

  it("caps at 3 per pair, excludes self, still lists notes that link to the target", () => {
    const index = makeIndex([
      makeNote("target", "Quasar Quasar self mention", { title: "Quasar" }),
      makeNote("a", ["Quasar 1", "Quasar 2", "Quasar 3", "Quasar 4"].join("\n")),
      makeNote("b", "See [[Quasar]] and also Quasar plain"),
    ]);
    const res = computeUnlinkedMentions(index, "target");
    expect(res.filter((m) => m.sourceSlug === "a")).toHaveLength(3);
    expect(res.some((m) => m.sourceSlug === "target")).toBe(false);
    expect(res.some((m) => m.sourceSlug === "b")).toBe(true);
    expect(res).toEqual(legacyUnlinkedMentions(index)["target"]);
  });

  it("returns the same cached array instance and [] for unknown slugs", () => {
    const index = makeIndex([
      makeNote("t", "x", { title: "Quasar" }),
      makeNote("s", "Quasar here"),
    ]);
    const first = computeUnlinkedMentions(index, "t");
    expect(computeUnlinkedMentions(index, "t")).toBe(first);
    expect(computeUnlinkedMentions(index, "toString")).toEqual([]);
    expect(computeUnlinkedMentions(index, "nope")).toEqual([]);
  });

  it("stays sound when comment stripping joins words or link removal splits them", () => {
    const index = makeIndex([
      makeNote("t1", "x", { title: "foobar" }),
      makeNote("t2", "x", { title: "foo" }),
      makeNote("src", "foo%%hidden%%bar\nfoo[[x]]bar"),
    ]);
    const legacy = legacyUnlinkedMentions(index);
    expect(legacy["t1"]?.length).toBeGreaterThan(0);
    expect(legacy["t2"]?.length).toBeGreaterThan(0);
    for (const slug of ["t1", "t2"]) {
      expect(computeUnlinkedMentions(index, slug), slug).toEqual(legacy[slug]);
    }
  });

  it("falls back to scanning all notes for terms with zero tokens or fold-unsafe chars", () => {
    const index = makeIndex([
      makeNote("emoji", "x", { title: "🚀🚀" }),
      makeNote("punct", "x", { title: "+++" }),
      makeNote("sun", "x", { title: "sun" }),
      makeNote("ioty", "x", { title: "αι" }),
      makeNote("src", "Launch 🚀🚀 now. Use +++ ok. The ſun is up. Grᾳ"),
      makeNote("src2", "ſun and ΑΙ and Αᾳ.\n+++ and 🚀🚀"),
    ]);
    const legacy = legacyUnlinkedMentions(index);
    for (const slug of Object.keys(index.notesBySlug)) {
      expect(computeUnlinkedMentions(index, slug), slug).toEqual(legacy[slug] ?? []);
    }
    expect(computeUnlinkedMentions(index, "emoji").length).toBeGreaterThan(0);
    expect(computeUnlinkedMentions(index, "sun").length).toBeGreaterThan(0);
  });

  it("matches legacy on seeded fuzz mini-indexes", () => {
    const termPool = [
      "Node.js", "C++", "Hệ thống", "he thong", "HỆ THỐNG", "Alpha2", "v2.0",
      "Quasar", "quasar", "🚀 launch", "🚀", "Knowledge Graph", "ſun", "Straße",
      "ΑΣ", "Éclair", "Éclair", "a_b", "AI", "Cà phê", "x+y",
    ];
    const chunkPool = [
      ...termPool,
      "node.js", "NODE.JS rocks", "c++ and C++11", "hệ thống mới", "HE THONG",
      "alpha2", "alpha 2", "Quasars", "the quasar,", "🚀 launch pad", "straße", "STRASSE",
      "ΑΣ", "ας", "Σ", "éclair", "ECLAIR", "sun", "Sun", "ſUN", "plain words",
      "cà phê sữa", "x+y=z", "AI", "ͅ",
    ];
    const wrappers = [
      (s: string) => s,
      (s: string) => `[[${s}]]`,
      (s: string) => `\`${s}\``,
      (s: string) => `[${s}](http://x.y/${s})`,
      (s: string) => `*${s}*`,
      (s: string) => `(${s})`,
    ];
    function rng(seed: number) {
      let s = seed >>> 0;
      return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    let hits = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const r = rng(seed);
      const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
      const notes: ObsidianNote[] = [];
      const n = 3 + Math.floor(r() * 6);
      for (let i = 0; i < n; i++) {
        const aliases: string[] = [];
        for (let k = Math.floor(r() * 3); k > 0; k--) aliases.push(pick(termPool));
        const lines: string[] = [];
        let fence = false;
        for (let l = Math.floor(r() * 7); l > 0; l--) {
          if (r() < 0.12) {
            lines.push(fence ? "```" : "```js");
            fence = !fence;
            continue;
          }
          const parts: string[] = [];
          for (let p = 1 + Math.floor(r() * 4); p > 0; p--) {
            parts.push(pick(wrappers)(pick(chunkPool)));
          }
          lines.push(parts.join(r() < 0.5 ? " " : ", "));
        }
        notes.push(
          makeNote(`n${i}`, lines.join("\n"), { title: pick(termPool), aliases })
        );
      }
      const index = makeIndex(notes);
      const legacy = legacyUnlinkedMentions(index);
      for (const note of notes) {
        expect(
          computeUnlinkedMentions(index, note.slug),
          `seed=${seed} slug=${note.slug}`
        ).toEqual(legacy[note.slug] ?? []);
        hits += (legacy[note.slug] ?? []).length;
      }
    }
    // Guard against a vacuous fuzz: legacy must produce plenty of mentions.
    expect(hits).toBeGreaterThan(200);
  });

  it("fold used by the pre-filter is consistent with regex /iu case equivalence", () => {
    const fold = (c: string) => c.toLowerCase().toUpperCase().toLowerCase();
    const word = /^[\p{L}\p{N}_]$/u;
    const wordMismatch: number[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const c = String.fromCodePoint(cp);
      const variants = new Set([
        c.toLowerCase(), c.toUpperCase(),
        c.toLowerCase().toUpperCase(), c.toUpperCase().toLowerCase(),
      ]);
      variants.delete(c);
      if (variants.size === 0) continue;
      const re = new RegExp(`^${escapeRegExp(c)}$`, "iu");
      for (const v of variants) {
        if ([...v].length !== 1 || !re.test(v)) continue;
        if (fold(c) !== fold(v)) throw new Error(`fold mismatch U+${cp.toString(16)} vs ${v}`);
        if (word.test(c) !== word.test(v)) wordMismatch.push(cp);
      }
    }
    // Only U+0345 (and its partners, handled by always-candidate fallback).
    expect([...new Set(wordMismatch)]).toEqual([0x345]);
  });

  it("uses parse-time tokens and extracts lines only for token-filter candidates", () => {
    const files: [string, string][] = [
      ["t.md", "---\ntitle: Quasar Nebula\n---\nTarget body"],
      ["hit.md", "A Quasar nebula appears here."],
      ["partial.md", "Only quasar, no second word."],
      ["miss.md", "Nothing relevant at all."],
    ];
    const index = assembleVaultIndex(
      files.map(([p, c]) => parseVaultEntry(p, c)).filter((e): e is VaultEntry => e !== null)
    );
    const tok = vi.mocked(tokenizeForMentions);
    const ext = vi.mocked(extractUnlinkedSearchLines);
    tok.mockClear();
    ext.mockClear();
    const res = computeUnlinkedMentions(index, "t");
    expect(res.map((m) => m.sourceSlug)).toEqual(["hit"]);
    // Only the candidate passing the token filter is re-extracted.
    expect(ext.mock.calls.map((c) => c[0])).toEqual(["A Quasar nebula appears here."]);
    // Source notes reuse their parse-time tokens: only the term is tokenized.
    expect(tok.mock.calls.map((c) => c[0])).toEqual(["Quasar Nebula"]);
  });

  it("does not re-tokenize or re-extract a note shared between two snapshots", () => {
    const shared = makeNote("shared", "Quasar is here\nand more Quasar");
    const target = makeNote("t", "x", { title: "Quasar" });
    const other = makeNote("o", "nothing relevant");
    const first = makeIndex([target, shared, other]);
    expect(computeUnlinkedMentions(first, "t").map((m) => m.sourceSlug)).toEqual([
      "shared",
      "shared",
    ]);

    const tok = vi.mocked(tokenizeForMentions);
    const ext = vi.mocked(extractUnlinkedSearchLines);
    tok.mockClear();
    ext.mockClear();
    const edited = makeNote("o", "now Quasar too");
    const second = makeIndex([target, shared, edited]);
    const res = computeUnlinkedMentions(second, "t");
    expect(res.map((m) => m.sourceSlug)).toEqual(["o", "shared", "shared"]);
    // Only the new note (edited) and the term are tokenized; shared is not.
    const tokenized = tok.mock.calls.map((c) => c[0]);
    expect(tokenized.some((t) => t.includes("Quasar is here"))).toBe(false);
    expect(tokenized).toContain("now Quasar too");
    // Lines are not retained (spec): "edited" is extracted once for its
    // (fallback) tokens and reused for verification; the unchanged candidate
    // "shared" is re-extracted for verification only, never re-tokenized.
    const extracted = ext.mock.calls.map((c) => c[0]);
    expect(extracted).toEqual(["now Quasar too", "Quasar is here\nand more Quasar"]);
  });
});
