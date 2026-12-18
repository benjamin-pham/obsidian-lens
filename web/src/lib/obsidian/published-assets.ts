import { resolveAssetPath } from "./parser";
import type { VaultIndex } from "./types";
import { extractAssetRefs, normalizeUnicode, stripObsidianComments } from "./vault-text";

type PublishedAssetsInput = Pick<VaultIndex, "notesBySlug" | "canvasesBySlug" | "assetsByName">;

function markdownRefs(markdown: string): string[] {
  return extractAssetRefs(stripObsidianComments(markdown));
}

interface CanvasRef {
  target: string;
  /** Text-node Markdown: canvas.ts renders it with slug "", so it resolves from the vault root. */
  textNode: boolean;
}

/** Canvas refs the viewer turns into asset URLs: file nodes, group backgrounds, text-node Markdown. */
function canvasAssetRefs(rawJson: string): CanvasRef[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const nodes = (parsed as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  const refs: CanvasRef[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const n = node as Record<string, unknown>;
    if (n.type === "file" && typeof n.file === "string" && n.file.trim()) {
      refs.push({ target: n.file.trim(), textNode: false });
    } else if (n.type === "group" && typeof n.background === "string" && n.background.trim()) {
      refs.push({ target: n.background.trim(), textNode: false });
    } else if (n.type === "text" && typeof n.text === "string") {
      for (const target of markdownRefs(n.text)) refs.push({ target, textNode: true });
    }
  }
  return refs;
}

/**
 * Assets an indexed note or canvas references, keyed by NFC vault-relative
 * path, valued by the on-disk relative path to open (`assetDiskPaths`, default
 * the key itself). `/api/v/<vault>/assets` serves nothing else, so unreferenced
 * attachments (drafts' images, stray files) stay private.
 */
export function collectPublishedAssets(
  index: PublishedAssetsInput,
  assetDiskPaths: ReadonlyMap<string, string> = new Map()
): Map<string, string> {
  const known = new Set(Object.values(index.assetsByName));
  const published = new Map<string, string>();
  const add = (target: string, currentRelPath: string) => {
    const resolved = normalizeUnicode(resolveAssetPath(target, currentRelPath, index));
    if (known.has(resolved) && !published.has(resolved)) {
      published.set(resolved, assetDiskPaths.get(resolved) ?? resolved);
    }
  };

  for (const note of Object.values(index.notesBySlug)) {
    for (const ref of markdownRefs(note.rawContent)) add(ref, note.filePath);
  }
  for (const canvas of Object.values(index.canvasesBySlug)) {
    for (const ref of canvasAssetRefs(canvas.rawJson)) {
      add(ref.target, ref.textNode ? "" : canvas.slug);
    }
  }
  return published;
}
