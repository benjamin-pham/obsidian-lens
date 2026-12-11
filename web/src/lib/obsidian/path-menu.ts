import type { TreeNode } from "./types";
import { noteHref } from "./url";

export type PathMenuTarget =
  | { kind: "file"; path: string; slug: string; title: string; fileKind: "note" | "canvas" }
  | { kind: "folder"; path: string };

type FileTarget = PathMenuTarget & { kind: "file" };
export interface TreeFileIndex {
  bySlug: Map<string, FileTarget>;
  basenameCounts: Map<string, number>;
}

export function targetFromNode(node: TreeNode): PathMenuTarget {
  return node.type === "folder"
    ? { kind: "folder", path: node.path }
    : { kind: "file", path: node.path, slug: node.slug, title: node.name, fileKind: node.kind ?? "note" };
}

function basename(target: FileTarget): string {
  return target.path.split("/").at(-1)!.replace(target.fileKind === "note" ? /\.md$/i : /\.canvas$/i, "");
}

function basenameKey(target: FileTarget): string {
  return `${target.fileKind}:${basename(target).toLowerCase()}`;
}

export function indexTreeFiles(tree: TreeNode[]): TreeFileIndex {
  const bySlug: TreeFileIndex["bySlug"] = new Map();
  const basenameCounts = new Map<string, number>();
  function visit(nodes: TreeNode[]) {
    for (const node of nodes) {
      const target = targetFromNode(node);
      if (target.kind === "file") {
        bySlug.set(target.slug, target);
        const key = basenameKey(target);
        basenameCounts.set(key, (basenameCounts.get(key) ?? 0) + 1);
      } else {
        visit(node.children ?? []);
      }
    }
  }
  visit(tree);
  return { bySlug, basenameCounts };
}

export function buildCopyPath(target: PathMenuTarget): string {
  return target.path;
}

export function buildCopyUrl(origin: string, vault: string, target: FileTarget): string {
  return origin + noteHref(vault, target.slug);
}

export function buildWikiLink(target: FileTarget, basenameCounts: Map<string, number>): string {
  const duplicate = (basenameCounts.get(basenameKey(target)) ?? 0) > 1;
  const link = duplicate
    ? target.fileKind === "note" ? target.path.replace(/\.md$/i, "") : target.path
    : basename(target) + (target.fileKind === "canvas" ? ".canvas" : "");
  return `[[${link}]]`;
}
