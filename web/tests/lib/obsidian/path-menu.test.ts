import { describe, expect, it } from "vitest";
import { buildCopyPath, buildCopyUrl, buildWikiLink, indexTreeFiles, targetFromNode, type PathMenuTarget } from "@/lib/obsidian/path-menu";
import { noteHref } from "@/lib/obsidian/url";
import type { TreeNode } from "@/lib/obsidian/types";

const plan: PathMenuTarget & { kind: "file" } = { kind: "file", path: "01 Projects/Plan.md", slug: "01 Projects/Plan", title: "Plan", fileKind: "note" };
const file = (path: string, kind: "note" | "canvas" = "note"): TreeNode => ({ type: "file", path, slug: path.replace(/\.(md|canvas)$/, ""), name: path.split("/").at(-1)!.replace(/\.(md|canvas)$/, ""), kind });

describe("path menu helpers", () => {
  it("copies raw file and folder paths", () => {
    expect(buildCopyPath(plan)).toBe("01 Projects/Plan.md");
    expect(buildCopyPath({ kind: "folder", path: "01 Projects" })).toBe("01 Projects");
  });
  it("builds a vault note URL", () => {
    expect(buildCopyUrl("https://h", "demo", plan)).toBe("https://h/v/demo/notes/01%20Projects/Plan");
  });
  it("encodes non-ASCII and spaces in URL only", () => {
    const target = { ...plan, path: "01 Dự án/Kế hoạch Q4.md", slug: "01 Dự án/Kế hoạch Q4" };
    expect(buildCopyPath(target)).toBe("01 Dự án/Kế hoạch Q4.md");
    expect(buildCopyUrl("https://h", "demo", target)).toBe("https://h" + noteHref("demo", target.slug));
    expect(buildCopyUrl("https://h", "demo", target)).toBe("https://h/v/demo/notes/01%20D%E1%BB%B1%20%C3%A1n/K%E1%BA%BF%20ho%E1%BA%A1ch%20Q4");
  });
  it.each([
    ["A/Plan.md", "note", 1, "[[Plan]]"],
    ["A/Plan.md", "note", 2, "[[A/Plan]]"],
    ["X/Home.canvas", "canvas", 1, "[[Home.canvas]]"],
    ["X/Home.canvas", "canvas", 2, "[[X/Home.canvas]]"],
  ] as const)("builds wiki-link for %s with count %s/%s", (path, fileKind, count, expected) => {
    const target = targetFromNode(file(path, fileKind)) as PathMenuTarget & { kind: "file" };
    expect(buildWikiLink(target, new Map([[`${fileKind}:${fileKind === "note" ? "plan" : "home"}`, count]]))).toBe(expected);
  });
  it("indexes nested files, defaults note kind, and excludes folders", () => {
    const node: TreeNode = { type: "file", path: "A/Plan.md", slug: "A/Plan", name: "Display title" };
    const tree: TreeNode[] = [{ type: "folder", path: "A", slug: "A", name: "A", children: [node, { type: "folder", path: "A/B", slug: "A/B", name: "B", children: [file("A/B/plan.md"), file("A/B/Plan.canvas", "canvas")] }] }];
    const index = indexTreeFiles(tree);
    expect([...index.bySlug.keys()]).toEqual(["A/Plan", "A/B/plan", "A/B/Plan"]);
    expect(index.bySlug.get("A/Plan")).toEqual({ kind: "file", path: "A/Plan.md", slug: "A/Plan", title: "Display title", fileKind: "note" });
    expect(index.basenameCounts).toEqual(new Map([["note:plan", 2], ["canvas:plan", 1]]));
    expect(targetFromNode(tree[0])).toEqual({ kind: "folder", path: "A" });
    expect(targetFromNode(node)).toEqual(index.bySlug.get("A/Plan"));
  });
  it("counts note and canvas basenames separately", () => {
    const index = indexTreeFiles([file("A/Plan.md"), file("B/Plan.canvas", "canvas")]);
    expect(buildWikiLink(index.bySlug.get("A/Plan")!, index.basenameCounts)).toBe("[[Plan]]");
    expect(buildWikiLink(index.bySlug.get("B/Plan")!, index.basenameCounts)).toBe("[[Plan.canvas]]");
  });
});
