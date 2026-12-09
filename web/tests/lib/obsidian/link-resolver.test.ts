import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getLinkResolver } from "@/lib/obsidian/link-resolver";
import type { ObsidianNote, VaultIndex } from "@/lib/obsidian/types";
import { buildVaultIndex, resolveWikiLink } from "@/lib/obsidian/vault";
import {
  extractWikiLinksFromMarkdown,
  normalizeLinkTarget,
  normalizeUnicode,
  stripMdExtension,
} from "@/lib/obsidian/vault-text";
import { writeRichVault } from "./fixtures/rich-vault";

function legacyResolve(
  target: string,
  index: VaultIndex
): { note: ObsidianNote | null; heading?: string } {
  const { notePart, heading } = normalizeLinkTarget(target);
  if (!notePart) {
    return { note: null, heading };
  }

  const notePartLower = notePart.toLowerCase();
  const sortedNotes = Object.values(index.notesBySlug).sort((a, b) =>
    a.slug.localeCompare(b.slug)
  );

  if (Object.hasOwn(index.notesBySlug, notePart)) {
    return { note: index.notesBySlug[notePart], heading };
  }
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (fileStem === notePart) {
      return { note, heading };
    }
  }

  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.toLowerCase() === notePartLower ||
      fileStem.toLowerCase() === notePartLower
    ) {
      return { note, heading };
    }
  }

  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    const fileBase = path.posix.basename(fileStem);
    const slugBase = path.posix.basename(note.slug);
    if (fileBase === notePart || slugBase === notePart) {
      return { note, heading };
    }
  }

  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    const fileBase = path.posix.basename(fileStem).toLowerCase();
    const slugBase = path.posix.basename(note.slug).toLowerCase();
    if (fileBase === notePartLower || slugBase === notePartLower) {
      return { note, heading };
    }
  }

  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.endsWith(`/${notePart}`) ||
      fileStem.endsWith(`/${notePart}`)
    ) {
      return { note, heading };
    }
  }
  for (const note of sortedNotes) {
    const fileStem = normalizeUnicode(stripMdExtension(note.filePath));
    if (
      note.slug.toLowerCase().endsWith(`/${notePartLower}`) ||
      fileStem.toLowerCase().endsWith(`/${notePartLower}`)
    ) {
      return { note, heading };
    }
  }

  for (const note of sortedNotes) {
    if (note.aliases.some((alias) => normalizeUnicode(alias) === notePart)) {
      return { note, heading };
    }
  }
  for (const note of sortedNotes) {
    if (
      note.aliases.some(
        (alias) => normalizeUnicode(alias).toLowerCase() === notePartLower
      )
    ) {
      return { note, heading };
    }
  }

  return { note: null, heading };
}

function mkNote(slug: string, filePath: string, aliases: string[] = []) {
  return { slug, filePath, aliases, title: slug } as unknown as ObsidianNote;
}

function mkIndex(notes: ObsidianNote[]): VaultIndex {
  const notesBySlug: Record<string, ObsidianNote> = {};
  for (const n of notes) notesBySlug[n.slug] = n;
  return { notesBySlug } as unknown as VaultIndex;
}

function slugOf(index: VaultIndex, target: string) {
  return resolveWikiLink(target, index).note?.slug ?? null;
}

describe("link resolver priority", () => {
  it("1: exact slug beats exact stem", () => {
    // note "x" has stem "folder/x"? use file stem == other slug
    const a = mkNote("a-slug", "target.md");
    const b = mkNote("target", "zzz.md");
    const index = mkIndex([a, b]);
    expect(slugOf(index, "target")).toBe("target");
  });

  it("1b: exact stem beats case-insensitive", () => {
    const a = mkNote("a", "Target.md");
    const b = mkNote("b", "target.md");
    expect(slugOf(mkIndex([a, b]), "target")).toBe("b");
  });

  it("2: case-insensitive slug/stem beats exact basename", () => {
    // Target "ZZ": note "zz" matches step 2 (lowercase slug). Note "a/ZZ" matches
    // step 3 (exact basename) and sorts BEFORE "zz", so only priority decides.
    const exactBase = mkNote("a/ZZ", "a/ZZ.md");
    const lowerSlug = mkNote("zz", "zz.md");
    expect(slugOf(mkIndex([exactBase]), "ZZ")).toBe("a/ZZ");
    expect(slugOf(mkIndex([lowerSlug]), "ZZ")).toBe("zz");
    expect(slugOf(mkIndex([exactBase, lowerSlug]), "ZZ")).toBe("zz");
  });

  it("3: exact basename beats case-insensitive basename", () => {
    const a = mkNote("a/Foo", "a/Foo.md");
    const b = mkNote("b/foo", "b/foo.md");
    expect(slugOf(mkIndex([a, b]), "foo")).toBe("b/foo");
  });

  it("3b: file base and slug base share one map (first sorted wins)", () => {
    const a = mkNote("a/slugbase", "a/filebase.md");
    const b = mkNote("b/x", "b/slugbase.md");
    expect(slugOf(mkIndex([a, b]), "slugbase")).toBe("a/slugbase");
    expect(slugOf(mkIndex([a, b]), "filebase")).toBe("a/slugbase");
  });

  it("4 vs 5: basename and suffix probes agree (step 4 can never lose to step 5)", () => {
    // Legacy compares the WHOLE target with the basename, so a multi-segment
    // target ("B/FOO") can never match step 4, and a single-segment target that
    // matches a suffix ("/foo") necessarily matches the basename too. The two
    // steps are therefore observably equivalent; pin the shared behaviour.
    const a = mkNote("a/b/Foo", "a/b/Foo.md");
    const c = mkNote("c/foo/bar", "c/foo/bar.md");
    expect(slugOf(mkIndex([a]), "FOO")).toBe("a/b/Foo");
    expect(slugOf(mkIndex([c]), "FOO")).toBeNull();
    expect(slugOf(mkIndex([a, c]), "FOO")).toBe("a/b/Foo");
    expect(slugOf(mkIndex([a]), "B/FOO")).toBe("a/b/Foo");
    expect(slugOf(mkIndex([c]), "B/FOO")).toBeNull();
  });

  it("5: exact suffix beats case-insensitive suffix", () => {
    const a = mkNote("a/Dir/x", "a/Dir/x.md");
    const b = mkNote("b/dir/x", "b/dir/x.md");
    expect(slugOf(mkIndex([a, b]), "dir/x")).toBe("b/dir/x");
    expect(slugOf(mkIndex([a, b]), "DIR/X")).toBe("a/Dir/x");
  });

  it("5b: suffix beats alias", () => {
    const a = mkNote("a", "a.md", ["dir/x"]);
    const b = mkNote("p/dir/x", "p/dir/x.md");
    expect(slugOf(mkIndex([a, b]), "dir/x")).toBe("p/dir/x");
  });

  it("6: exact alias beats case-insensitive alias; alias is last resort", () => {
    const a = mkNote("a", "a.md", ["kg"]);
    const b = mkNote("b", "b.md", ["KG"]);
    expect(slugOf(mkIndex([a, b]), "KG")).toBe("b");
    expect(slugOf(mkIndex([a, b]), "Kg")).toBe("a");
  });

  it("basename tie: a/x.md beats b/x.md", () => {
    const index = mkIndex([mkNote("b/x", "b/x.md"), mkNote("a/x", "a/x.md")]);
    expect(slugOf(index, "x")).toBe("a/x");
  });

  it("handles .md suffix, headings, and heading-only targets", () => {
    const index = mkIndex([mkNote("x", "x.md")]);
    expect(resolveWikiLink("x.md", index).note?.slug).toBe("x");
    expect(resolveWikiLink("x#H", index)).toMatchObject({
      note: expect.objectContaining({ slug: "x" }),
      heading: "H",
    });
    expect(resolveWikiLink("#H", index)).toEqual({ note: null, heading: "H" });
  });

  it("resolves an NFD target to the NFC note", () => {
    const index = mkIndex([mkNote("Ghi chú", "Ghi chú.md")]);
    expect(slugOf(index, "Ghi chú")).toBe("Ghi chú");
  });

  it("does not trip on prototype-ish keys", () => {
    const index = mkIndex([mkNote("x", "x.md")]);
    expect(slugOf(index, "__proto__")).toBeNull();
    expect(slugOf(index, "constructor")).toBeNull();
  });

  it("caches one resolver per index", () => {
    const index = mkIndex([mkNote("x", "x.md")]);
    expect(getLinkResolver(index)).toBe(getLinkResolver(index));
    expect(getLinkResolver(index)).not.toBe(getLinkResolver(mkIndex([])));
  });
});

describe("link resolver equivalence with legacy implementation", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "link-resolver-"));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function walk(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, out);
      else out.push(full);
    }
    return out;
  }

  it("matches legacy for every fixture target plus adversarial targets", async () => {
    writeRichVault(tmpDir);
    const index = await buildVaultIndex(tmpDir);

    const targets = new Set<string>();
    for (const file of walk(tmpDir)) {
      if (file.endsWith(".md")) {
        for (const l of extractWikiLinksFromMarkdown(fs.readFileSync(file, "utf8"))) {
          targets.add(l.target);
        }
      } else if (file.endsWith(".canvas")) {
        try {
          const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
            nodes?: Array<{ type?: string; file?: string }>;
          };
          for (const n of data.nodes ?? []) {
            if (n.type === "file" && n.file) targets.add(n.file);
          }
        } catch {
          /* ignore */
        }
      }
    }

    // Derive adversarial targets from real notes.
    for (const note of Object.values(index.notesBySlug)) {
      const base = path.posix.basename(note.slug);
      targets.add(note.slug);
      targets.add(note.slug.toUpperCase());
      targets.add(note.slug.toLowerCase());
      targets.add(`${note.slug}.md`);
      targets.add(base);
      targets.add(base.toUpperCase());
      targets.add(`${base}#Heading`);
      targets.add(`${base}|alias`);
      targets.add(note.filePath);
      targets.add(note.filePath.normalize("NFD"));
      targets.add(note.slug.normalize("NFD"));
      const parts = note.slug.split("/");
      for (let i = 1; i < parts.length; i++) {
        targets.add(parts.slice(i).join("/"));
        targets.add(parts.slice(i).join("/").toUpperCase());
      }
      for (const alias of note.aliases) {
        targets.add(alias);
        targets.add(alias.toUpperCase());
        targets.add(alias.normalize("NFD"));
      }
    }
    for (const t of [
      "#Heading",
      "[[projects/alpha]]",
      "ALPHA",
      "Alpha.md",
      "projects/ALPHA",
      "pha",
      "s/alpha",
      "nonexistent",
      "no/such/path",
      "",
      "  ",
      "./alpha",
      "projects\\alpha",
      "Ghi%20ch%C3%BA",
      "__proto__",
    ]) {
      targets.add(t);
    }

    expect(targets.size).toBeGreaterThan(40);
    for (const target of targets) {
      const expected = legacyResolve(target, index);
      const actual = resolveWikiLink(target, index);
      expect(
        { slug: actual.note?.slug ?? null, heading: actual.heading },
        `target=${JSON.stringify(target)}`
      ).toEqual({ slug: expected.note?.slug ?? null, heading: expected.heading });
    }
  });
});

describe("link resolver seeded fuzz equivalence", () => {
  const FOLDERS = ["a", "b", "A", "dir", "Dir"];
  const BASES = ["x", "X", "foo", "Foo", "bar", "Ghi chú"];

  function lcg(seed: number) {
    let state = seed >>> 0;
    return (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 4294967296) * n);
    };
  }

  it("matches legacyResolve on 50 random mini-indexes", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rnd = lcg(seed);
      const pick = <T,>(arr: T[]) => arr[rnd(arr.length)];
      const slugs = new Set<string>();
      const notes: ObsidianNote[] = [];
      for (let i = 0; i < 8; i++) {
        const depth = rnd(3);
        const segs: string[] = [];
        for (let d = 0; d < depth; d++) segs.push(pick(FOLDERS));
        segs.push(pick(BASES));
        const slug = segs.join("/");
        if (slugs.has(slug)) continue;
        slugs.add(slug);
        notes.push(mkNote(slug, `${slug}.md`, []));
      }
      for (const n of notes) {
        const k = rnd(3);
        for (let j = 0; j < k; j++) {
          const other = pick(notes);
          n.aliases.push(
            pick([
              path.posix.basename(other.slug),
              other.slug,
              pick(BASES).toUpperCase(),
              "Alias" + rnd(3),
            ])
          );
        }
      }
      const index = mkIndex(notes);
      for (let t = 0; t < 30; t++) {
        const other = pick(notes);
        const parts = other.slug.split("/");
        let target = pick([
          other.slug,
          path.posix.basename(other.slug),
          parts.slice(rnd(parts.length)).join("/"),
          pick(BASES),
          pick(FOLDERS) + "/" + pick(BASES),
          "nonexistent" + rnd(3),
          other.aliases[0] ?? "Alias0",
        ]);
        const mode = rnd(5);
        if (mode === 0) target = target.toUpperCase();
        else if (mode === 1) target = target.toLowerCase();
        else if (mode === 2) target += ".md";
        else if (mode === 3) target += "#Heading";
        const expected = legacyResolve(target, index);
        const actual = resolveWikiLink(target, index);
        expect(
          { slug: actual.note?.slug ?? null, heading: actual.heading },
          `seed=${seed} target=${JSON.stringify(target)}`
        ).toEqual({
          slug: expected.note?.slug ?? null,
          heading: expected.heading,
        });
      }
    }
  });
});
