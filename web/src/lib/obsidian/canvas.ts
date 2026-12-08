import path from "node:path";
import {
  extractBlockById,
  extractHeadingSection,
  parseNoteMarkdown,
  resolveAssetPath,
} from "./parser";
import type {
  CanvasBounds,
  CanvasEnd,
  CanvasSide,
  ObsidianCanvas,
  ParsedCanvas,
  ResolvedCanvasEdge,
  ResolvedCanvasNode,
  VaultIndex,
} from "./types";
import { resolveWikiLink, stripObsidianComments } from "./vault";

const IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".svg",
  ".webp",
  ".avif",
  ".bmp",
  ".ico",
]);
const VIDEO_EXTS = new Set([".mp4", ".webm"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg"]);

function encodePathSegments(pathValue: string): string {
  return pathValue
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function isValidSide(val: unknown): val is CanvasSide {
  return val === "top" || val === "right" || val === "bottom" || val === "left";
}

function isValidEnd(val: unknown): val is CanvasEnd {
  return val === "none" || val === "arrow";
}

function isFinitePositive(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val > 0;
}

function isFiniteNumber(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val);
}

function sanitizeHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function classifyAssetKind(
  ext: string
): "image" | "pdf" | "video" | "audio" | "other" {
  if (IMAGE_EXTS.has(ext)) return "image";
  if (ext === ".pdf") return "pdf";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  return "other";
}

/**
 * Parses a JSON Canvas 1.0 `.canvas` file and resolves node Markdown/assets on the server.
 */
export async function parseCanvasFile(
  canvas: ObsidianCanvas,
  index: VaultIndex
): Promise<ParsedCanvas> {
  let rawObj: unknown;
  try {
    rawObj = JSON.parse(canvas.rawJson);
  } catch {
    return { nodes: [], edges: [], bounds: null, invalidJson: true };
  }

  if (!rawObj || typeof rawObj !== "object") {
    return { nodes: [], edges: [], bounds: null, invalidJson: true };
  }

  const record = rawObj as { nodes?: unknown; edges?: unknown };
  const rawNodes = Array.isArray(record.nodes) ? record.nodes : [];
  const rawEdges = Array.isArray(record.edges) ? record.edges : [];

  const groupNodes: ResolvedCanvasNode[] = [];
  const foregroundNodes: ResolvedCanvasNode[] = [];
  const validNodeIds = new Set<string>();
  const knownAssets = new Set(Object.values(index.assetsByName));

  for (const rawNode of rawNodes) {
    if (!rawNode || typeof rawNode !== "object") continue;
    const n = rawNode as Record<string, unknown>;
    const id = typeof n.id === "string" ? n.id : "";
    const type = n.type;
    if (
      !id ||
      validNodeIds.has(id) ||
      (type !== "text" && type !== "file" && type !== "link" && type !== "group") ||
      !isFiniteNumber(n.x) ||
      !isFiniteNumber(n.y) ||
      !isFinitePositive(n.width) ||
      !isFinitePositive(n.height)
    ) {
      continue;
    }

    const base: ResolvedCanvasNode = {
      id,
      type,
      x: n.x,
      y: n.y,
      width: n.width,
      height: n.height,
      ...(typeof n.color === "string" ? { color: n.color } : {}),
    };

    if (type === "text") {
      const text = typeof n.text === "string" ? n.text : "";
      const parsed = await parseNoteMarkdown(text, "", index);
      base.html = parsed.html;
      foregroundNodes.push(base);
    } else if (type === "file") {
      const filePath = typeof n.file === "string" ? n.file.trim() : "";
      const subpath = typeof n.subpath === "string" ? n.subpath.trim() : "";
      base.filePath = filePath;

      const ext = path.posix.extname(filePath).toLowerCase();
      if (ext === ".md" || ext === "") {
        base.fileKind = "note";
        const { note } = resolveWikiLink(
          subpath ? `${filePath}${subpath}` : filePath,
          index
        );
        if (note) {
          base.noteSlug = note.slug;
          base.noteTitle = note.title;
          let contentToParse = note.rawContent;
          if (subpath.startsWith("#")) {
            const ref = subpath.slice(1).trim();
            const clean = stripObsidianComments(note.rawContent);
            const sliced = ref.startsWith("^")
              ? extractBlockById(clean, ref)
              : extractHeadingSection(clean, ref);
            if (sliced !== null) {
              contentToParse = sliced;
            }
          }
          const parsed = await parseNoteMarkdown(contentToParse, note.slug, index);
          base.html = parsed.html;
        }
      } else {
        base.fileKind = classifyAssetKind(ext);
        const resolved = resolveAssetPath(filePath, canvas.slug, index);
        if (knownAssets.has(resolved)) {
          const fragment =
            base.fileKind === "pdf" && subpath.startsWith("#") ? subpath : "";
          base.assetUrl = `/api/assets/${encodePathSegments(resolved)}${fragment}`;
        }
      }
      foregroundNodes.push(base);
    } else if (type === "link") {
      base.url = sanitizeHttpUrl(n.url);
      foregroundNodes.push(base);
    } else {
      if (typeof n.label === "string") base.label = n.label;
      if (typeof n.background === "string" && n.background.trim()) {
        const bgResolved = resolveAssetPath(n.background.trim(), canvas.slug, index);
        base.background = `/api/assets/${encodePathSegments(bgResolved)}`;
      }
      if (
        n.backgroundStyle === "cover" ||
        n.backgroundStyle === "ratio" ||
        n.backgroundStyle === "repeat"
      ) {
        base.backgroundStyle = n.backgroundStyle;
      }
      groupNodes.push(base);
    }

    validNodeIds.add(id);
  }

  const nodes = [...groupNodes, ...foregroundNodes];

  const edges: ResolvedCanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();
  for (const rawEdge of rawEdges) {
    if (!rawEdge || typeof rawEdge !== "object") continue;
    const e = rawEdge as Record<string, unknown>;
    const id = typeof e.id === "string" ? e.id : "";
    const fromNode = typeof e.fromNode === "string" ? e.fromNode : "";
    const toNode = typeof e.toNode === "string" ? e.toNode : "";
    if (
      !id ||
      seenEdgeIds.has(id) ||
      !validNodeIds.has(fromNode) ||
      !validNodeIds.has(toNode)
    ) {
      continue;
    }
    seenEdgeIds.add(id);

    edges.push({
      id,
      fromNode,
      ...(isValidSide(e.fromSide) ? { fromSide: e.fromSide } : {}),
      fromEnd: isValidEnd(e.fromEnd) ? e.fromEnd : "none",
      toNode,
      ...(isValidSide(e.toSide) ? { toSide: e.toSide } : {}),
      toEnd: isValidEnd(e.toEnd) ? e.toEnd : "arrow",
      ...(typeof e.color === "string" ? { color: e.color } : {}),
      ...(typeof e.label === "string" ? { label: e.label } : {}),
    });
  }

  let bounds: CanvasBounds | null = null;
  if (nodes.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      if (node.x < minX) minX = node.x;
      if (node.y < minY) minY = node.y;
      if (node.x + node.width > maxX) maxX = node.x + node.width;
      if (node.y + node.height > maxY) maxY = node.y + node.height;
    }
    bounds = {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  return { nodes, edges, bounds };
}
