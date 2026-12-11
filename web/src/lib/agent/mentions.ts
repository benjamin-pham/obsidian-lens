import type { TreeNode } from "@/lib/obsidian/types";

export type MentionKind = "file" | "directory";
export interface MentionQuery {
  start: number;
  end: number;
  kind: MentionKind | null;
  query: string;
}

export function findMentionQuery(text: string, caret: number): MentionQuery | null {
  const tokens = /(?<!\S)@(?:(file|directory):)?("[^"]*(?:"|$)|[^\s"]*)/g;
  for (const match of text.matchAll(tokens)) {
    const start = match.index;
    const end = start + match[0].length;
    if (caret <= start || caret > end) continue;
    const kind = (match[1] as MentionKind | undefined) ?? null;
    const prefixLength = 1 + (kind ? kind.length + 1 : 0);
    const query = text.slice(start + prefixLength, caret);
    return { start, end, kind, query: query.replace(/^"/, "").replace(/"$/, "") };
  }
  return null;
}

export function formatMentionToken(kind: MentionKind, path: string): string {
  return `@${kind}:${/\s/.test(path) ? `"${path}"` : path}`;
}

export interface MentionItem {
  kind: MentionKind;
  path: string;
  name: string;
  fileKind?: "note" | "canvas";
}

export function flattenTree(tree: TreeNode[]): MentionItem[] {
  const items: MentionItem[] = [];
  for (const node of tree) {
    if (!(/\s/.test(node.path) && node.path.includes('"'))) {
      items.push({
        kind: node.type === "folder" ? "directory" : "file",
        path: node.path,
        name: node.name,
        ...(node.type === "file" && node.kind ? { fileKind: node.kind } : {}),
      });
    }
    if (node.children) items.push(...flattenTree(node.children));
  }
  return items;
}

export function rankMentionItems(
  items: MentionItem[],
  q: MentionQuery,
  limit = 20,
): MentionItem[] {
  const query = q.query.normalize("NFC").toLowerCase();
  return items
    .filter((item) => q.kind === null || item.kind === q.kind)
    .map((item) => {
      const name = item.name.normalize("NFC").toLowerCase();
      const path = item.path.normalize("NFC").toLowerCase();
      const rank = name.startsWith(query) ? 0 : name.includes(query) ? 1 : path.includes(query) ? 2 : 3;
      return { item, rank };
    })
    .filter(({ rank }) => rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ item }) => item);
}

// The lookbehind enforces start/whitespace without consuming it.
// Captures: 1 = kind, 2 = path (including quotes); match.index points at @.
export const MENTION_RE = /(?<!\S)@(file|directory):("[^"]+"|\S+)/g;
