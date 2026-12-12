import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { ToolError, createLedger, neighbors, outline, readSection, resolveNote, searchTool, vaultMap } from "@/lib/agent/vault-tools";

let tmp: string;
let index: VaultIndex;

function w(rel: string, body: string) {
  const f = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body);
}

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-"));
  w("Hub.md", "# Hub\nHub of things. [[A]] [[B]] [[C]]\n");
  w("A.md", "---\ndescription: About A\ntags: [x]\n---\n# A\nintro text alpha\n## Notes\nfirst notes\n## Notes\nsecond notes\n[[Deep/D]]\n");
  w("B.md", "# B\nBeta note. More text here.\n");
  w("C.md", "---\ntags: [x]\n---\n# C\ngamma\n");
  w("Deep/D.md", "# D\nDeep note about alpha.\n");
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as ToolError).code; }
  return null;
};

describe("vault tools", () => {
  it("vaultMap ranks Hub first by degree and lists folders and tag counts", () => {
    const m = vaultMap(index);
    expect(m.totalNotes).toBe(5);
    expect(m.hubs[0].slug).toBe("Hub");
    expect(m.folders).toContain("Deep");
    expect(m.tags.find((t) => t.tag === "x")?.count).toBe(2);
  });
  it("resolveNote accepts slug, filePath, filePath without .md; rejects '../x' and unknown", () => {
    expect(resolveNote(index, "Deep/D").slug).toBe("Deep/D");
    expect(resolveNote(index, "Deep/D.md").slug).toBe("Deep/D");
    expect(code(() => resolveNote(index, "../x"))).toBe("not_found");
    expect(code(() => resolveNote(index, "nope"))).toBe("not_found");
  });
  it("searchTool caps limit at 8 and returns ~150-char snippets", () => {
    const long = Array.from({ length: 12 }, (_, i) => `# N${i}\n${"word ".repeat(100)}zebra\n`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-s-"));
    long.forEach((c, i) => fs.writeFileSync(path.join(dir, `N${i}.md`), c));
    return buildVaultIndex(dir, "s").then((idx) => {
      const r = searchTool(idx, "zebra", 50);
      expect(r.length).toBe(8);
      expect(r[0].snippet.length).toBeLessThanOrEqual(150);
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });
  it("neighbors depth 1 of Hub = A,B,C outgoing; depth 2 adds Deep/D; depth 5 clamped", () => {
    const d1 = neighbors(index, "Hub", 1);
    expect(d1.map((n) => n.slug).sort()).toEqual(["A", "B", "C"]);
    expect(d1.every((n) => n.relation === "outgoing" && n.distance === 1)).toBe(true);
    const d2 = neighbors(index, "Hub", 2);
    expect(d2.find((n) => n.slug === "Deep/D")?.distance).toBe(2);
    expect(neighbors(index, "Hub", 5)).toEqual(d2);
  });
  it("neighbors uses frontmatter description, else the first sentence", () => {
    const n = neighbors(index, "Hub", 1);
    expect(n.find((x) => x.slug === "A")?.description).toBe("About A");
    expect(n.find((x) => x.slug === "B")?.description).toBe("Beta note.");
  });
  it("neighbors returns at most 30 notes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-n-"));
    const links = Array.from({ length: 40 }, (_, i) => `[[P${i}]]`).join(" ");
    fs.writeFileSync(path.join(dir, "Root.md"), `# Root\n${links}\n`);
    for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dir, `P${i}.md`), `# P${i}\nx\n`);
    const idx = await buildVaultIndex(dir, "n");
    expect(neighbors(idx, "Root", 2).length).toBe(30);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("outline lists sections with keys notes and notes-2", () => {
    const o = outline(index, "A");
    const keys = o.sections.map((s) => s.key);
    expect(keys).toContain("notes");
    expect(keys).toContain("notes-2");
  });
  it("readSection returns one section; whole note when key omitted; truncates at 6000", async () => {
    const l = createLedger();
    const r = readSection(index, "A", l, "notes-2");
    expect(r.content).toContain("second notes");
    expect(r.content).not.toContain("first notes");
    expect(r.key).toBe("notes-2");
    const whole = readSection(index, "B", l);
    expect(whole.key).toBeNull();
    expect(whole.content).toContain("Beta");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-t-"));
    fs.writeFileSync(path.join(dir, "Big.md"), `# Big\n${"x".repeat(9000)}\n`);
    const idx = await buildVaultIndex(dir, "b");
    const big = readSection(idx, "Big", createLedger(), "big");
    expect(big.truncated).toBe(true);
    expect(big.content.length).toBe(6000);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("readSection throws already_read for a repeated slug#key", () => {
    const l = createLedger();
    readSection(index, "A", l, "notes");
    expect(code(() => readSection(index, "A", l, "notes"))).toBe("already_read");
  });
  it("accepts a pre-existing seen set", () => {
    const seen = new Set<string>(["A#notes"]);
    expect(code(() => readSection(index, "A", createLedger(seen), "notes"))).toBe("already_read");
  });
  it("readSection throws budget_exceeded on the 9th read or over 40000 chars", async () => {
    const l = createLedger();
    const ref = ["Hub", "A", "B", "C", "Deep/D"];
    for (let i = 0; i < 5; i++) readSection(index, ref[i], l);
    readSection(index, "A", l, "notes");
    readSection(index, "A", l, "notes-2");
    readSection(index, "A", l, "a");
    expect(l.reads).toBe(8);
    expect(code(() => readSection(index, "B", l, "b"))).toBe("budget_exceeded");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-c-"));
    for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(dir, `M${i}.md`), `# M${i}\n${"y".repeat(5990)}\n`);
    const idx = await buildVaultIndex(dir, "c");
    const l2 = createLedger();
    for (let i = 0; i < 6; i++) readSection(idx, `M${i}`, l2);
    expect(l2.chars).toBeGreaterThan(35_000);
    expect(code(() => readSection(idx, "M6", l2))).toBe("budget_exceeded");
    expect(l2.reads).toBe(6);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("readSection with unknown key throws bad_args listing valid keys", () => {
    try {
      readSection(index, "A", createLedger(), "zzz");
      throw new Error("no throw");
    } catch (e) {
      expect((e as ToolError).code).toBe("bad_args");
      expect((e as ToolError).message).toContain("notes-2");
    }
  });

  describe("comments are not exposed", () => {
    let cidx: VaultIndex;
    let cdir: string;
    beforeAll(async () => {
      cdir = fs.mkdtempSync(path.join(os.tmpdir(), "vault-tools-c-"));
      fs.writeFileSync(path.join(cdir, "Other.md"), "# Other\nplain\n");
      fs.writeFileSync(
        path.join(cdir, "Secret.md"),
        "# Secret\nvisible zebra text VISIBLE_START %%CMT_A%% end\n\n%%\nCMT_B\n## onlyincomment\n[[Other]]\n%%\n\n<!-- CMT_C zebra -->\n\n## Shown\nshown body\n"
      );
      cidx = await buildVaultIndex(cdir, "c");
    });
    afterAll(() => fs.rmSync(cdir, { recursive: true, force: true }));

    it("readSection output has no comment text", () => {
      const all = readSection(cidx, "Secret", createLedger());
      expect(all.content).not.toContain("CMT_");
      expect(all.content).toContain("shown body");
      const o = outline(cidx, "Secret");
      const k = o.sections.find((s) => s.heading === "Shown")!.key;
      expect(readSection(cidx, "Secret", createLedger(), k).content).not.toContain("CMT_");
    });
    it("outline hides headings inside comments", () => {
      expect(outline(cidx, "Secret").sections.map((s) => s.key).join(",")).not.toContain("onlyincomment");
      expect(outline(cidx, "Secret").sections.map((s) => s.heading)).not.toContain("onlyincomment");
    });
    it("neighbors does not link through comments", () => {
      expect(neighbors(cidx, "Other").map((n) => n.slug)).not.toContain("Secret");
    });
    it("search snippet has no comment text", () => {
      const r = searchTool(cidx, "zebra");
      expect(r.length).toBeGreaterThan(0);
      for (const x of r) expect(x.snippet).not.toContain("CMT_");
    });
  });
});
