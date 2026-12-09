import { describe, expect, it, vi } from "vitest";
import { parseSearchQuery, searchVault } from "@/lib/obsidian/search";
import * as vaultModule from "@/lib/obsidian/vault";
import type { ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

// ESM namespaces cannot be spied on, so wrap the real function in a
// pass-through vi.fn via a module mock (hoisted above the imports).
vi.mock("@/lib/obsidian/vault", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/obsidian/vault")>();
  return {
    ...actual,
    stripObsidianComments: vi.fn(actual.stripObsidianComments),
  };
});

function makeNote(
  slug: string,
  rawContent: string,
  overrides: Partial<ObsidianNote> = {}
): ObsidianNote {
  return {
    slug,
    filePath: `${slug}.md`,
    title: overrides.title ?? slug,
    tags: overrides.tags ?? [],
    aliases: overrides.aliases ?? [],
    rawContent,
    excerpt: rawContent.slice(0, 80),
    frontmatter: overrides.frontmatter ?? {},
    wordCount: 10,
    charCount: 50,
    ...overrides,
  };
}

function makeIndex(notes: ObsidianNote[]): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const n of notes) {
    notesBySlug[n.slug] = n;
  }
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

describe("search engine", () => {
  it("parses tag:#, path:, quoted phrases, and free-text terms", () => {
    expect(parseSearchQuery('tag:#dev path:projects "exact phrase" nextjs')).toEqual({
      tagFilters: ["dev"],
      pathFilters: ["projects"],
      terms: ["exact phrase", "nextjs"],
    });
  });

  it("matches tag hierarchies, applies AND across terms, ranks title above body, and ignores comments", () => {
    const index = makeIndex([
      makeNote("projects/web", "General guide for building apps.", {
        title: "NextJS Architecture",
        tags: ["dev/nextjs"],
      }),
      makeNote(
        "notes/body-match",
        "Here we mention nextjs twice: nextjs is great. %% secretPhrase %%",
        {
          title: "Random Note",
          tags: ["dev"],
        }
      ),
      makeNote("notes/devops", "Devops note mentioning nextjs.", {
        title: "DevOps",
        tags: ["devops"],
      }),
    ]);

    const res = searchVault(index, "tag:#dev nextjs");
    expect(res.totalNotes).toBe(2);
    expect(res.results.map((r) => r.slug)).toEqual([
      "projects/web",
      "notes/body-match",
    ]);

    const bodyResult = res.results[1];
    expect(bodyResult.matches.length).toBeGreaterThanOrEqual(2);
    const firstMatch = bodyResult.matches[0];
    expect(
      firstMatch.excerpt.slice(firstMatch.matchStart, firstMatch.matchEnd).toLowerCase()
    ).toBe("nextjs");

    const commentSearch = searchVault(index, "secretPhrase");
    expect(commentSearch.totalNotes).toBe(0);
  });

  it("supports tag-only or path-only filter queries and returns empty for blank query", () => {
    const index = makeIndex([
      makeNote("projects/one", "Body one", { tags: ["alpha"] }),
      makeNote("other/two", "Body two", { tags: ["beta"] }),
    ]);

    expect(searchVault(index, "   ").results).toEqual([]);
    const tagOnly = searchVault(index, "tag:alpha path:projects");
    expect(tagOnly.totalNotes).toBe(1);
    expect(tagOnly.results[0].slug).toBe("projects/one");
  });

  it("matches notes when the search term appears only in aliases", () => {
    const index = makeIndex([
      makeNote("kg", "Graph concepts and nodes.", {
        title: "Knowledge Graph",
        aliases: ["KG-Alias"],
      }),
    ]);

    const res = searchVault(index, "KG-Alias");
    expect(res.totalNotes).toBe(1);
    expect(res.results[0].slug).toBe("kg");
  });
});

describe("search bounds (F5)", () => {
  it("dedupes repeated terms case-insensitively", () => {
    expect(parseSearchQuery("a ".repeat(100)).terms).toHaveLength(1);
    expect(parseSearchQuery("Foo foo FOO").terms).toEqual(["Foo"]);
  });

  it("caps the number of terms at 16", () => {
    const q = Array.from({ length: 40 }, (_, i) => `term${i}`).join(" ");
    expect(parseSearchQuery(q).terms).toHaveLength(16);
  });

  it("bounds occurrence counting and stored matches on huge notes", () => {
    const index = makeIndex([makeNote("big", "a".repeat(200000))]);
    const started = performance.now();
    const res = searchVault(index, "a");
    const elapsed = performance.now() - started;
    expect(res.results[0].matchCount).toBeLessThanOrEqual(1000);
    expect(res.totalMatches).toBeLessThanOrEqual(1000);
    expect(res.results[0].matches.length).toBeLessThanOrEqual(5);
    expect(elapsed).toBeLessThan(100);
  });

  it("truncates an over-long query to 256 characters", () => {
    const res = searchVault(makeIndex([makeNote("n", "x")]), "q".repeat(10000));
    expect(res.query).toHaveLength(256);
  });

  it("strips comments once per note across repeated searches", () => {
    const spy = vi.mocked(vaultModule.stripObsidianComments);
    const index = makeIndex([
      makeNote("one", "alpha beta %%hidden%%"),
      makeNote("two", "alpha gamma"),
    ]);
    spy.mockClear();
    searchVault(index, "alpha");
    searchVault(index, "beta");
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
