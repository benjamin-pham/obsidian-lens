import type { TreeNode, VaultIndex } from "@/lib/obsidian/types";
import { MENTION_RE, type MentionKind } from "./mentions";

export interface MentionToken { raw: string; kind: MentionKind; target: string }

export function parseMentions(prompt: string): MentionToken[] {
  const tokens: MentionToken[] = [];
  const seen = new Set<string>();
  for (const match of prompt.matchAll(new RegExp(MENTION_RE))) {
    if (seen.has(match[0])) continue;
    seen.add(match[0]);
    tokens.push({ raw: match[0], kind: match[1] as MentionKind, target: match[2].replace(/^"|"$/g, "") });
    if (tokens.length === 10) break;
  }
  return tokens;
}

export type ResolvedMention =
  | { token: MentionToken; status: "file"; title: string; path: string }
  | { token: MentionToken; status: "folder"; path: string; items: { title: string; path: string }[]; more: number }
  | { token: MentionToken; status: "ambiguous"; candidates: string[] }
  | { token: MentionToken; status: "not_found" };

const nfc = (value: string) => value.normalize("NFC");
const folded = (value: string) => nfc(value).toLowerCase();
const basename = (value: string) => value.slice(value.lastIndexOf("/") + 1);
const withoutExtension = (value: string) => value.replace(/\.(md|canvas)$/i, "");

export function resolveMentions(tokens: MentionToken[], index: VaultIndex): ResolvedMention[] {
  const files = [...Object.values(index.notesBySlug), ...Object.values(index.canvasesBySlug)];
  const folders: TreeNode[] = [];
  const visit = (nodes: TreeNode[]) => {
    for (const node of nodes) {
      if (node.type === "folder") folders.push(node);
      if (node.children) visit(node.children);
    }
  };
  visit(index.tree);
  const filesByPath = new Map(files.map((file) => [nfc(file.filePath), file]));
  return tokens.map((token): ResolvedMention => {
    if (token.kind === "directory") {
      const exact = folders.find((folder) => nfc(folder.path) === nfc(token.target));
      const matches = exact ? [exact] : folders.filter((folder) => folded(folder.name) === folded(token.target));
      if (matches.length > 1) return { token, status: "ambiguous", candidates: matches.slice(0, 5).map((folder) => folder.path) };
      if (!matches.length) return { token, status: "not_found" };
      const items: { title: string; path: string }[] = [];
      const collect = (nodes: TreeNode[]) => {
        for (const node of nodes) {
          if (node.type === "file") {
            const file = filesByPath.get(nfc(node.path));
            if (file) items.push({ title: file.title, path: file.filePath });
          }
          if (node.children) collect(node.children);
        }
      };
      collect(matches[0].children ?? []);
      return { token, status: "folder", path: matches[0].path, items: items.slice(0, 50), more: Math.max(0, items.length - 50) };
    }
    const exact = files.find((file) => nfc(file.filePath) === nfc(token.target));
    const matches = exact ? [exact] : files.filter((file) =>
      folded(basename(file.filePath)) === folded(token.target) ||
      folded(withoutExtension(basename(file.filePath))) === folded(token.target));
    if (matches.length > 1) return { token, status: "ambiguous", candidates: matches.slice(0, 5).map((file) => file.filePath) };
    if (!matches.length) return { token, status: "not_found" };
    return { token, status: "file", title: matches[0].title, path: matches[0].filePath };
  });
}

const singleLine = (value: string) => value.replace(/[\p{Cc}\u2028\u2029]+/gu, " ");

export function buildMentionBlock(resolved: ResolvedMention[]): string {
  if (!resolved.length) return "";
  const lines = resolved.map((mention) => {
    let description: string;
    switch (mention.status) {
      case "file":
        description = `${/\.canvas$/i.test(mention.path) ? "Canvas" : "Note"} "${singleLine(mention.title)}" (${singleLine(mention.path)})`;
        break;
      case "folder":
        description = `Folder "${singleLine(mention.path)}": ${mention.items.map((item) => `${singleLine(item.title)} (${singleLine(item.path)})`).join(", ")}${mention.more > 0 ? ` (+${mention.more} more)` : ""}`;
        break;
      case "ambiguous":
        description = `ambiguous: ${mention.candidates.map(singleLine).join(", ")}`;
        break;
      case "not_found":
        description = "not found in the vault";
    }
    return `- ${singleLine(mention.token.raw)} → ${description}`;
  });
  return ["The user referenced these vault items; prioritise them:", ...lines].join("\n");
}
