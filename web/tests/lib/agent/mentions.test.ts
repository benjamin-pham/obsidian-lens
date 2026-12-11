import { describe, expect, it } from "vitest";
import * as mentions from "@/lib/agent/mentions";

describe("findMentionQuery", () => {
  it.each([
    ["hi @pla", 7, { start: 3, end: 7, kind: null, query: "pla" }],
    ["@file:pl", 8, { start: 0, end: 8, kind: "file", query: "pl" }],
    ["@directory:Pro", 14, { start: 0, end: 14, kind: "directory", query: "Pro" }],
    ['@file:"Meet', 11, { start: 0, end: 11, kind: "file", query: "Meet" }],
    ["mail a@b.com", 12, null],
    ["hi @pla", 3, null],
    ["@file:Plan next", 15, null],
    ["line\n@", 6, { start: 5, end: 6, kind: null, query: "" }],
    ["hi @planet", 6, { start: 3, end: 10, kind: null, query: "pl" }],
    ['@file:"Meeting notes/Q4.md" next', 14, { start: 0, end: 27, kind: "file", query: "Meeting" }],
  ])("detects the active query in %j at %i", (text, caret, expected) => {
    expect(mentions.findMentionQuery(text, caret)).toEqual(expected);
  });
});

describe("formatMentionToken", () => {
  it.each([
    ["file", "A/Plan.md", "@file:A/Plan.md"],
    ["file", "Meeting notes/Q4 plan.md", '@file:"Meeting notes/Q4 plan.md"'],
    ["directory", "Projects", "@directory:Projects"],
    ["directory", "Two\tWords", '@directory:"Two\tWords"'],
  ] as const)("formats %s %j", (kind, path, expected) => {
    expect(mentions.formatMentionToken(kind, path)).toBe(expected);
  });
});

describe("flattenTree", () => {
  it("uses paths and display names, preserves canvas kind and excludes unrepresentable paths", () => {
    expect(mentions.flattenTree([
      { name: "Projects", slug: "projects", path: "Projects", type: "folder", children: [
        { name: "Display title", slug: "projects", path: "Projects/index.md", type: "file", kind: "note" },
        { name: "Board", slug: "board", path: "Projects/Board.canvas", type: "file", kind: "canvas" },
        { name: "Unsafe", slug: "unsafe", path: 'a "b" c.md', type: "file" },
        { name: 'Quote', slug: "quote", path: 'a"b.md', type: "file" },
      ] },
      { name: "Hidden folder", slug: "hidden", path: 'bad "folder"', type: "folder", children: [
        { name: "Child", slug: "child", path: "safe.md", type: "file" },
      ] },
    ])).toEqual([
      { kind: "directory", name: "Projects", path: "Projects" },
      { kind: "file", name: "Display title", path: "Projects/index.md", fileKind: "note" },
      { kind: "file", name: "Board", path: "Projects/Board.canvas", fileKind: "canvas" },
      { kind: "file", name: "Quote", path: 'a"b.md' },
      { kind: "file", name: "Child", path: "safe.md" },
    ]);
  });
});

describe("rankMentionItems", () => {
  const items: mentions.MentionItem[] = [
    { kind: "file", name: "Other", path: "Planning/Other.md" },
    { kind: "file", name: "My plan", path: "My plan.md" },
    { kind: "directory", name: "PLANs", path: "PLANs" },
    { kind: "file", name: "Plan", path: "Plan.md" },
  ];
  const q = { start: 0, end: 5, kind: null, query: "pLa" } as const;

  it("ranks name prefixes then name substrings then path substrings, ignoring case", () => {
    expect(mentions.rankMentionItems(items, q).map((item) => item.name))
      .toEqual(["PLANs", "Plan", "My plan", "Other"]);
    expect(items.map((item) => item.name)).toEqual(["Other", "My plan", "PLANs", "Plan"]);
  });
  it("filters kinds and unmatched paths", () => {
    expect(mentions.rankMentionItems(items, { ...q, kind: "directory" })).toEqual([items[2]]);
    expect(mentions.rankMentionItems(items, { ...q, kind: "file" }).map((item) => item.name))
      .toEqual(["Plan", "My plan", "Other"]);
    expect(mentions.rankMentionItems(items, { ...q, query: "missing" })).toEqual([]);
  });
  it("defaults to 20 results and accepts a smaller explicit limit", () => {
    const many = Array.from({ length: 25 }, (_, i): mentions.MentionItem => ({
      kind: "file", name: `Plan ${i}`, path: `Plan ${i}.md`,
    }));
    expect(mentions.rankMentionItems(many, q)).toEqual(many.slice(0, 20));
    expect(mentions.rankMentionItems(many, q, 2)).toEqual(many.slice(0, 2));
    expect(mentions.rankMentionItems(many, q, 0)).toEqual([]);
  });
  it("compares NFD queries with NFC paths and names", () => {
    expect(mentions.rankMentionItems([
      { kind: "file", name: "Kế hoạch", path: "Kế hoạch.md" },
    ], { ...q, query: "Kế".normalize("NFD") })).toHaveLength(1);
  });
});

describe("MENTION_RE", () => {
  it("finds global typed tokens only at text start or after whitespace, with stable captures", () => {
    const text = '@file:Plan.md a@file:No.md (@directory:No)\n@directory:"Meeting notes"\t@file:Board.canvas';
    const matches = [...text.matchAll(mentions.MENTION_RE)];
    expect(matches.map((match) => [match[0], match[1], match[2], match.index])).toEqual([
      ["@file:Plan.md", "file", "Plan.md", 0],
      ['@directory:"Meeting notes"', "directory", '"Meeting notes"', 43],
      ["@file:Board.canvas", "file", "Board.canvas", 70],
    ]);
  });
  it("does not parse bare autocomplete queries or empty paths", () => {
    expect([..."@plan @file: @directory:".matchAll(mentions.MENTION_RE)]).toEqual([]);
  });
});
