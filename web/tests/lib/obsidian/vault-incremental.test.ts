import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLinkResolver, linkResolverTablesOf } from "@/lib/obsidian/link-resolver";
import type { VaultIndex } from "@/lib/obsidian/types";
import { assembleVaultIndex } from "@/lib/obsidian/vault-assemble";
import { parseVaultEntry, type VaultEntry } from "@/lib/obsidian/vault-entry";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import { createVaultIndexService, type VaultIndexService } from "@/lib/obsidian/vault-service";
vi.mock("@/lib/obsidian/vault-entry", async (orig) => {
  const actual = await orig<typeof import("@/lib/obsidian/vault-entry")>();
  return { ...actual, parseVaultEntry: vi.fn(actual.parseVaultEntry) };
});

function entriesOf(files: Record<string, string | undefined>): VaultEntry[] {
  return Object.entries(files)
    .filter((f): f is [string, string] => f[1] !== undefined)
    .map(([rel, content]) => parseVaultEntry(rel, content))
    .filter((e): e is VaultEntry => e !== null);
}

/** Key-order sensitive: compared as strings, not deep-equal objects. */
function json(index: VaultIndex): string {
  return JSON.stringify(index);
}

/** Assembly with no previous snapshot: nothing is reused. */
function fresh(entries: VaultEntry[]): VaultIndex {
  return assembleVaultIndex(entries);
}

const BASE = {
  "a.md": "# A\n[[B]] and [[Alias X]] and [[Missing]] and [[c]]\n",
  "b.md": "---\naliases: [Alias X]\n---\n# B\n",
  "sub/c.md": "# C\n[[a]]\n",
};

describe("incremental assembly: link resolver reuse", () => {
  it("reuses resolver tables after a body/title-only edit and matches a fresh assembly", () => {
    const first = assembleVaultIndex(entriesOf(BASE));
    const edited = entriesOf({
      ...BASE,
      "a.md": "# A\n[[B]] again, [[Alias X]], [[Missing]] and now [[sub/c]]\n",
      "b.md": "---\naliases: [Alias X]\ntitle: Bee\n---\n# B body changed\n",
    });
    const second = assembleVaultIndex(edited, first);
    // Same slugs, file paths and aliases: the tables are reused, not rebuilt.
    expect(linkResolverTablesOf(first)).toBeDefined();
    expect(linkResolverTablesOf(second)).toBe(linkResolverTablesOf(first));
    expect(json(second)).toEqual(json(fresh(edited)));
    // Results map to the current snapshot's note objects, not stale ones.
    expect(getLinkResolver(second).resolve("Alias X").note).toBe(second.notesBySlug["b"]);
    expect(second.notesBySlug["b"]).not.toBe(first.notesBySlug["b"]);
    expect(second.outgoingLinksBySlug["a"][0].targetTitle).toBe("Bee");
  });

  it("reuses per-source link results only while their target notes are unchanged", () => {
    const base = entriesOf(BASE);
    const first = assembleVaultIndex(base);
    // Only b.md changes (title): a.md and sub/c.md keep their entry objects.
    const [b2] = entriesOf({ "b.md": "---\naliases: [Alias X]\ntitle: Bee\n---\n# B\n" });
    const edited = base.map((e) => (e.relPath === "b.md" ? b2 : e));
    const second = assembleVaultIndex(edited, first);
    expect(json(second)).toEqual(json(fresh(edited)));
    // c -> a: nothing changed, the outgoing list object is shared.
    expect(second.outgoingLinksBySlug["sub/c"]).toBeDefined();
    expect(second.outgoingLinksBySlug["sub/c"]).toBe(first.outgoingLinksBySlug["sub/c"]);
    // a -> b: b's title changed, so a's list is rebuilt with the new title.
    expect(second.outgoingLinksBySlug["a"]).not.toBe(first.outgoingLinksBySlug["a"]);
    expect(second.outgoingLinksBySlug["a"][0]).toMatchObject({ targetSlug: "b", targetTitle: "Bee" });
    expect(second.backlinksBySlug["b"].map((x) => x.sourceSlug)).toEqual(["a"]);
  });

  it("reused tables reference the current snapshot's notes, not superseded ones", () => {
    const first = assembleVaultIndex(entriesOf({ "a.md": "old body ".repeat(1000), "b.md": "x" }));
    const oldA = first.notesBySlug["a"];
    let idx = first;
    for (let i = 0; i < 5; i++) {
      idx = assembleVaultIndex(entriesOf({ "a.md": `new body ${i}`, "b.md": `y${i}` }), idx);
    }
    const tables = linkResolverTablesOf(idx) as { notesBySlug: Record<string, unknown> };
    expect(tables).toBe(linkResolverTablesOf(first));
    expect(idx.notesBySlug["a"]).not.toBe(oldA);
    expect(tables.notesBySlug["a"]).toBe(idx.notesBySlug["a"]);
    expect(tables.notesBySlug).toBe(idx.notesBySlug);
  });

  it("rebuilds when an alias, a file path or the note set changes", () => {
    const variants: Record<string, string>[] = [
      { ...BASE, "b.md": "---\naliases: [Alias X, Missing]\n---\n# B\n" },
      { ...BASE, "b.md": "# B no aliases\n" },
      { ...BASE, "Missing.md": "# now exists\n" },
      { "a.md": BASE["a.md"], "b.md": BASE["b.md"] },
      { "a.md": BASE["a.md"], "b.md": BASE["b.md"], "other/c.md": BASE["sub/c.md"] },
    ];
    for (const files of variants) {
      const before = assembleVaultIndex(entriesOf(BASE));
      const entries = entriesOf(files);
      const next = assembleVaultIndex(entries, before);
      expect(linkResolverTablesOf(next), JSON.stringify(files)).not.toBe(
        linkResolverTablesOf(before)
      );
      expect(json(next), JSON.stringify(files)).toEqual(json(fresh(entries)));
    }
  });

  it("without a previous snapshot nothing is reused", () => {
    const entries = entriesOf(BASE);
    const first = assembleVaultIndex(entries);
    const second = assembleVaultIndex(entries);
    expect(linkResolverTablesOf(second)).not.toBe(linkResolverTablesOf(first));
    expect(second.tree).not.toBe(first.tree);
    expect(second.outgoingLinksBySlug["a"]).not.toBe(first.outgoingLinksBySlug["a"]);
    expect(json(second)).toBe(json(first));
  });

  it("an unrelated fresh assembly in between does not disturb reuse from `previous`", () => {
    const base = entriesOf({ ...BASE, "d.md": "# D\n[[B]]\n" });
    const first = assembleVaultIndex(base);
    // e.g. buildVaultIndex (generateStaticParams, API with vaultDir) between rounds,
    // over the same entries and over other ones.
    assembleVaultIndex(base);
    assembleVaultIndex(entriesOf({ ...BASE, "z.md": "# Z\n[[a]]" }));
    const [a2] = entriesOf({ "a.md": "# A\n[[B]] and [[Alias X]] and [[Missing]] and [[c]] more\n" });
    const edited = base.map((e) => (e.relPath === "a.md" ? a2 : e));
    const second = assembleVaultIndex(edited, first);
    expect(linkResolverTablesOf(second)).toBe(linkResolverTablesOf(first));
    expect(second.tree).toBe(first.tree);
    // d -> b: neither changed, so its plan (and outgoing list) is reused.
    expect(second.outgoingLinksBySlug["d"]).toBe(first.outgoingLinksBySlug["d"]);
    expect(json(second)).toBe(json(fresh(edited)));
  });

  it("caches the assembly resolver on the returned snapshot", () => {
    const index = assembleVaultIndex(entriesOf(BASE));
    const tables = linkResolverTablesOf(index);
    expect(tables).toBeDefined();
    expect(getLinkResolver(index).resolve("B").note).toBe(index.notesBySlug["b"]);
    expect(linkResolverTablesOf(index)).toBe(tables);
  });
});

describe("incremental assembly: file tree and tag tree reuse", () => {
  const FILES = {
    "a.md": "---\ntags: [x/y]\n---\n# A #inline\n",
    "d/b.md": "# B\n",
    "d/index.md": "# D index\n",
    "board.canvas": "{}",
  };
  const variant = (files: Record<string, string | undefined>) => {
    const first = assembleVaultIndex(entriesOf(FILES));
    const entries = entriesOf(files);
    const next = assembleVaultIndex(entries, first);
    expect(json(next), JSON.stringify(files)).toEqual(json(fresh(entries)));
    return { first, next };
  };

  it("shares both trees after a body-only edit", () => {
    const { first, next } = variant({ ...FILES, "d/b.md": "# B\nnew body\n" });
    expect(next.tree).toBe(first.tree);
    expect(next.tagTree).toBe(first.tagTree);
  });

  it("rebuilds the file tree on title/path/canvas changes, the tag tree on tag changes", () => {
    const titled = variant({ ...FILES, "d/b.md": "---\ntitle: Bee\n---\n# B\n" });
    expect(titled.next.tree).not.toBe(titled.first.tree);
    expect(titled.next.tagTree).toBe(titled.first.tagTree);

    const moved = variant({ ...FILES, "e/b.md": FILES["d/b.md"], "d/b.md": undefined });
    expect(moved.next.tree).not.toBe(moved.first.tree);

    const canvas = variant({ ...FILES, "board2.canvas": "{}" });
    expect(canvas.next.tree).not.toBe(canvas.first.tree);

    const tagged = variant({ ...FILES, "d/b.md": "# B #fresh\n" });
    expect(tagged.next.tagTree).not.toBe(tagged.first.tagTree);
    expect(tagged.next.tree).toBe(tagged.first.tree);
  });
});

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("incremental assembly: seeded edit sequences", () => {
  it("matches a fresh assembly (no previous snapshot) after every step", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {}); // collision warnings
    // Without a previous snapshot the assembly reuses nothing (own resolver
    // tables, hence its own source plans): always a fresh assembly, and it
    // does not evict the incremental chain's plans.
    const freshAssemble = (entries: VaultEntry[]) => assembleVaultIndex(entries);

    const PATHS = [
      "a.md", "A.md", "b.md", "B.MD", "a/index.md", "a/Index.md", "x/y.md", "x/y/index.md",
      "Café.md", "Cafe\u0301.md", "__proto__.md", "constructor.md", "n/1.md", "n/2.md", "n/10.md",
      "d/e/f.md", "board.canvas", "img/p.png",
    ];
    const TARGETS = [
      "a", "A", "b", "x/y", "y", "Café", "Cafe\u0301", "__proto__", "constructor", "1", "n/10",
      "f", "e/f", "Missing", "Alias One", "alias one", "b|label", "a#Head", "a#^blk", "b.md",
      "ſtar", "board",
    ];
    let reusedTables = 0;
    let sharedTrees = 0;
    let sharedPlans = 0;
    let previous: VaultIndex | null = null;
    for (let run = 0; run < 25; run++) {
      const rnd = mulberry32(1000 + run);
      const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
      const content = (rel: string): string => {
        if (rel.endsWith(".canvas")) return `{"nodes":[],"edges":[],"v":${Math.floor(rnd() * 3)}}`;
        if (!rel.toLowerCase().endsWith(".md")) return "";
        const fm: string[] = [];
        if (rnd() < 0.4) fm.push(`title: ${pick(["Alpha", "Beta", "Star", "Café"])}`);
        if (rnd() < 0.4) fm.push(`aliases: [${pick(["Alias One", "alias one", "b", "Missing", "Star"])}]`);
        if (rnd() < 0.4) fm.push(`tags: [${pick(["t/a", "t/b", "T/a", "u"])}]`);
        if (rnd() < 0.05) fm.push("draft: true");
        const body: string[] = [];
        const n = Math.floor(rnd() * 6);
        for (let i = 0; i < n; i++) {
          body.push(`${pick(["see", "Star idea", "#tag", "%%c%%", "`[[a]]`"])} [[${pick(TARGETS)}]]`);
        }
        const text = (fm.length ? `---\n${fm.join("\n")}\n---\n` : "") + body.join(rnd() < 0.2 ? "\r\n" : "\n");
        return text;
      };
      const files = new Map<string, VaultEntry | null>();
      const put = (rel: string) => files.set(rel, parseVaultEntry(rel, content(rel)));
      for (let i = 0; i < 8; i++) put(pick(PATHS));

      for (let step = 0; step < 20; step++) {
        const op = rnd();
        const keys = [...files.keys()];
        if (op < 0.2 || keys.length === 0) put(pick(PATHS));
        else if (op < 0.35) files.delete(pick(keys));
        else if (op < 0.45) {
          // Rename: the old path disappears, its content lands elsewhere.
          const from = pick(keys);
          const entry = files.get(from);
          files.delete(from);
          const to = pick(PATHS);
          const text = entry?.kind === "note" ? entry.note.rawContent : content(to);
          files.set(to, parseVaultEntry(to, to.toLowerCase().endsWith(".md") ? text : content(to)));
        } else put(pick(keys)); // body/frontmatter re-roll of an existing file
        // Unchanged files keep their entry objects; input order is shuffled.
        const entries = [...files.values()].filter((e): e is VaultEntry => e !== null);
        for (let i = entries.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [entries[i], entries[j]] = [entries[j], entries[i]];
        }
        const incremental = assembleVaultIndex(entries, previous);
        if (previous && linkResolverTablesOf(incremental) === linkResolverTablesOf(previous)) {
          reusedTables++;
        }
        if (previous && incremental.tree === previous.tree) sharedTrees++;
        if (previous) {
          for (const slug of Object.keys(incremental.outgoingLinksBySlug)) {
            if (incremental.outgoingLinksBySlug[slug] === previous.outgoingLinksBySlug[slug]) sharedPlans++;
          }
        }
        previous = incremental;
        const expected = freshAssemble(entries);
        expect(json(incremental), `run ${run} step ${step}`).toBe(json(expected));
        for (const t of TARGETS) {
          const got = getLinkResolver(incremental).resolve(t).note;
          const want = getLinkResolver(expected).resolve(t).note;
          expect(got?.slug ?? null, `${t} run ${run} step ${step}`).toBe(want?.slug ?? null);
          if (got) expect(got).toBe(incremental.notesBySlug[got.slug]);
        }
      }
    }
    // The sequences really exercise the reuse paths.
    expect(reusedTables).toBeGreaterThan(100);
    expect(sharedTrees).toBeGreaterThan(50);
    expect(sharedPlans).toBeGreaterThan(100);
    warn.mockRestore();
  }, 20_000);
});

describe("incremental refresh: identical re-reads", () => {
  let dir: string;
  let svc: VaultIndexService | null = null;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-incr-"));
  });
  afterEach(async () => {
    svc?.close();
    await svc?.whenIdle();
    svc = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("buildVaultIndex between refreshes does not disturb the service's reuse", async () => {
    fs.writeFileSync(path.join(dir, "a.md"), "# A\n[[b]]\n");
    fs.writeFileSync(path.join(dir, "b.md"), "# B\n[[a]]\n");
    fs.writeFileSync(path.join(dir, "c.md"), "# C\n[[b]]\n");
    svc = createVaultIndexService({ root: dir, vault: path.basename(dir), watch: false, reconcileIntervalMs: 1e9 });
    const first = await svc.getVaultIndex();
    const tables = linkResolverTablesOf(first);
    expect(tables).toBeDefined();

    const built = await buildVaultIndex(dir);
    expect(linkResolverTablesOf(built)).not.toBe(tables);

    fs.writeFileSync(path.join(dir, "a.md"), "# A body edit\n[[b]]\n");
    svc.markDirty(["a.md"]);
    const second = await svc.getVaultIndex();
    expect(second).not.toBe(first);
    expect(linkResolverTablesOf(second)).toBe(tables);
    expect(second.outgoingLinksBySlug["c"]).toBe(first.outgoingLinksBySlug["c"]);
    expect(json(second)).toBe(json(await buildVaultIndex(dir)));
  });

  it("does not re-parse a dirty file whose bytes are unchanged", async () => {
    fs.writeFileSync(path.join(dir, "a.md"), "# A\n[[b]]\n");
    fs.mkdirSync(path.join(dir, "f"));
    fs.writeFileSync(path.join(dir, "f", "b.md"), "# B\n");
    svc = createVaultIndexService({ root: dir, vault: path.basename(dir), watch: false, reconcileIntervalMs: 1e9 });
    const first = await svc.getVaultIndex();
    const parse = vi.mocked(parseVaultEntry);
    parse.mockClear();

    svc.markDirty(["a.md", "f", "f/b.md"]);
    expect(await svc.getVaultIndex()).toBe(first);
    expect(svc.version).toBe(1);
    expect(parse).not.toHaveBeenCalled();

    fs.writeFileSync(path.join(dir, "f", "b.md"), "# B changed\n");
    svc.markDirty(["f/b.md"]);
    const second = await svc.getVaultIndex();
    expect(parse.mock.calls.map((c) => c[0])).toEqual(["f/b.md"]);
    expect(second.notesBySlug["f/b"].rawContent).toContain("changed");
    expect(second.notesBySlug["a"]).toBe(first.notesBySlug["a"]);
  });
});
