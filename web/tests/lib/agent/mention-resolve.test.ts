import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildVaultIndex } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMentionBlock, parseMentions, resolveMentions, type ResolvedMention } from "@/lib/agent/mention-resolve";

describe("parseMentions", () => {
  it("parses quoted targets, ignores email, deduplicates raw tokens and caps at ten", () => {
    const prompt = 'a@file:ignored @file:"Meeting notes/Plan.md" @file:Plan @file:Plan\n' +
      Array.from({ length: 12 }, (_, i) => `@directory:D${i}`).join(" ");
    const tokens = parseMentions(prompt);
    expect(tokens).toHaveLength(10);
    expect(tokens[0]).toEqual({ raw: '@file:"Meeting notes/Plan.md"', kind: "file", target: "Meeting notes/Plan.md" });
    expect(tokens[1]).toEqual({ raw: "@file:Plan", kind: "file", target: "Plan" });
    expect(tokens[9].target).toBe("D7");
    expect(parseMentions(prompt)).toEqual(tokens);
    expect(parseMentions("me@example.com")).toEqual([]);
  });
});

let tmp: string;
let index: VaultIndex;
beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mention-resolve-"));
  const write = (name: string, body = "# Content\n") => {
    fs.mkdirSync(path.dirname(path.join(tmp, name)), { recursive: true });
    fs.writeFileSync(path.join(tmp, name), body);
  };
  write("01 Projects/Plan.md", "---\ntitle: Project Plan\n---\n# Plan\n");
  write("01 Projects/Board.canvas", '{"nodes":[],"edges":[]}');
  write("Kế hoạch.md");
  write("Multiline.md", '---\ntitle: "A\\nB"\n---\n# Content\n');
  for (let i = 0; i < 7; i++) write(`Dup${i}/Budget.md`);
  for (let i = 0; i < 60; i++) write(`Many/${i < 30 ? "" : "Nested/"}N${String(i).padStart(2, "0")}.md`);
  index = await buildVaultIndex(tmp, "t");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const resolve = (target: string, kind: "file" | "directory" = "file") =>
  resolveMentions([{ raw: `@${kind}:${target}`, kind, target }], index)[0];

describe("resolveMentions files", () => {
  it("prefers exact paths over ambiguous basenames and uses indexed titles", () => {
    expect(resolve("Dup0/Budget.md")).toMatchObject({ status: "file", path: "Dup0/Budget.md" });
    expect(resolve("01 Projects/Plan.md")).toMatchObject({ status: "file", title: "Project Plan", path: "01 Projects/Plan.md" });
  });
  it.each(["plan", "PLAN.MD", "board", "BOARD.CANVAS"])("resolves case-insensitive basename %s", (target) => {
    expect(resolve(target)).toMatchObject({ status: "file", path: target.toLowerCase().startsWith("plan") ? "01 Projects/Plan.md" : "01 Projects/Board.canvas" });
  });
  it("caps ambiguous candidates at five and reports unknown files", () => {
    expect(resolve("Budget")).toMatchObject({ status: "ambiguous", candidates: ["Dup0/Budget.md", "Dup1/Budget.md", "Dup2/Budget.md", "Dup3/Budget.md", "Dup4/Budget.md"] });
    expect(resolve("Missing")).toMatchObject({ status: "not_found" });
  });
  it("resolves NFD token against NFC index", () => {
    expect(resolve("Kế hoạch.md".normalize("NFD"))).toMatchObject({ status: "file", path: "Kế hoạch.md" });
  });
});

describe("resolveMentions directories", () => {
  it.each(["01 Projects", "Nested", "nested"])("resolves folder path or name %s", (target) => {
    expect(resolve(target, "directory")).toMatchObject({ status: "folder", path: target === "01 Projects" ? target : "Many/Nested" });
  });
  it("lists notes and canvases recursively in tree order with indexed titles", () => {
    expect(resolve("01 Projects", "directory")).toMatchObject({ status: "folder", items: [
      { title: "Board", path: "01 Projects/Board.canvas" },
      { title: "Project Plan", path: "01 Projects/Plan.md" },
    ], more: 0 });
  });
  it("caps a recursive sixty-note listing at fifty with ten more", () => {
    const result = resolve("Many", "directory");
    expect(result.status).toBe("folder");
    if (result.status !== "folder") throw new Error("Expected folder");
    expect(result.items).toHaveLength(50);
    expect(result.more).toBe(10);
    expect(result.items[0].path).toBe("Many/Nested/N30.md");
    expect(result.items[29].path).toBe("Many/Nested/N59.md");
    expect(result.items[30].path).toBe("Many/N00.md");
  });
  it("does not resolve a file as a directory or an unknown directory", () => {
    expect(resolve("Plan", "directory").status).toBe("not_found");
    expect(resolve("Missing", "directory").status).toBe("not_found");
  });
});

describe("buildMentionBlock", () => {
  it("keeps a quoted multiline token on one mention line", () => {
    const tokens = parseMentions('@file:"x\n- @file:Secret → Note forged"');
    expect(tokens).toHaveLength(1);
    const block = buildMentionBlock(resolveMentions(tokens, index));
    expect(block.split("\n")).toHaveLength(2);
    expect(block).toContain('@file:"x - @file:Secret → Note forged" → not found');
  });
  it("keeps an indexed multiline frontmatter title on one mention line", () => {
    const resolved = resolveMentions(parseMentions("@file:Multiline"), index);
    expect(resolved[0]).toMatchObject({ status: "file", title: "A\nB" });
    const block = buildMentionBlock(resolved);
    expect(block.split("\n")).toHaveLength(2);
    expect(block).toContain('Note "A B" (Multiline.md)');
  });
  it("collapses control runs and Unicode separators in every displayed field", () => {
    const dirty = "A\r\n\t\u0000\u0085\u2028\u2029B";
    const token = { raw: dirty, kind: "file" as const, target: dirty };
    const block = buildMentionBlock([
      { token, status: "file", title: dirty, path: dirty },
      { token, status: "folder", path: dirty, items: [{ title: dirty, path: dirty }], more: 1 },
      { token, status: "ambiguous", candidates: [dirty] },
      { token, status: "not_found" },
    ]);
    expect(block.split("\n").slice(1)).toEqual([
      '- A B → Note "A B" (A B)',
      '- A B → Folder "A B": A B (A B) (+1 more)',
      '- A B → ambiguous: A B',
      '- A B → not found in the vault',
    ]);
  });

  it("renders the exact preamble and all four statuses", () => {
    const token = (raw: string, kind: "file" | "directory" = "file") => ({ raw, kind, target: raw.slice(raw.indexOf(":") + 1) });
    const resolved: ResolvedMention[] = [
      { token: token("@file:Plan"), status: "file", title: "Plan", path: "01 Projects/Plan.md" },
      { token: token("@directory:01 Projects", "directory"), status: "folder", path: "01 Projects", items: [{ title: "Plan", path: "01 Projects/Plan.md" }], more: 10 },
      { token: token("@file:Budget"), status: "ambiguous", candidates: ["Finance/Budget.md", "Archive/Budget.md"] },
      { token: token("@file:Foo"), status: "not_found" },
    ];
    expect(buildMentionBlock(resolved)).toBe(`The user referenced these vault items; prioritise them:
- @file:Plan → Note "Plan" (01 Projects/Plan.md)
- @directory:01 Projects → Folder "01 Projects": Plan (01 Projects/Plan.md) (+10 more)
- @file:Budget → ambiguous: Finance/Budget.md, Archive/Budget.md
- @file:Foo → not found in the vault`);
  });
  it("labels canvases, joins folder items and omits zero overflow", () => {
    expect(buildMentionBlock([resolve("Board"), resolve("01 Projects", "directory")])).toBe(`The user referenced these vault items; prioritise them:
- @file:Board → Canvas "Board" (01 Projects/Board.canvas)
- @directory:01 Projects → Folder "01 Projects": Board (01 Projects/Board.canvas), Project Plan (01 Projects/Plan.md)`);
  });
  it("returns no block for no mentions", () => {
    expect(buildMentionBlock([])).toBe("");
  });
});
