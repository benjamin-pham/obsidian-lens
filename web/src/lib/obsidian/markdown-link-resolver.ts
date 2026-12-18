import path from "node:path";
import type { ObsidianCanvas, ObsidianNote, VaultIndex } from "./types";
import { resolveCanvasLink, resolveWikiLink } from "./vault";
import {
  normalizeUnicode,
  safeDecodeURIComponent,
  stripMdExtension,
} from "./vault-text";

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Result of resolving a Markdown link target against a vault snapshot. */
export type ResolvedMarkdownTarget =
  | { kind: "external" }
  | { kind: "hash"; heading: string }
  | { kind: "note"; note: ObsidianNote; heading?: string }
  | { kind: "canvas"; canvas: ObsidianCanvas }
  | { kind: "asset"; assetPath: string; fragment: string }
  | { kind: "unresolved"; targetHint: string };

interface ParsedTarget {
  cleanedPath: string;
  relativeCandidate: string | null;
  escapedRoot: boolean;
  targetHint: string;
  rawFragment: string;
}

const lowerNotesCache = new WeakMap<
  Record<string, ObsidianNote>,
  Map<string, ObsidianNote>
>();

const lowerAssetsCache = new WeakMap<
  Record<string, string>,
  Map<string, string>
>();

function isExternalUrl(trimmed: string): boolean {
  return trimmed.startsWith("//") || URL_SCHEME.test(trimmed);
}

function parseTarget(rawTarget: string, currentRelPath: string): ParsedTarget {
  const trimmed = rawTarget.trim();
  const hashIdx = trimmed.indexOf("#");
  const rawPathWithQuery = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx);
  const rawFragment = hashIdx === -1 ? "" : trimmed.slice(hashIdx + 1);

  const queryIdx = rawPathWithQuery.indexOf("?");
  const rawPath = (
    queryIdx === -1 ? rawPathWithQuery : rawPathWithQuery.slice(0, queryIdx)
  ).trim();

  const decoded = normalizeUnicode(
    safeDecodeURIComponent(rawPath).replace(/\\/g, "/")
  );

  if (!decoded) {
    return {
      cleanedPath: "",
      relativeCandidate: null,
      escapedRoot: false,
      targetHint: "",
      rawFragment,
    };
  }

  if (decoded.startsWith("/")) {
    const stripped = decoded.replace(/^\/+/, "");
    if (!stripped) {
      return {
        cleanedPath: "",
        relativeCandidate: null,
        escapedRoot: false,
        targetHint: decoded,
        rawFragment,
      };
    }
    const normalizedRoot = path.posix.normalize(stripped);
    if (normalizedRoot === ".." || normalizedRoot.startsWith("../")) {
      return {
        cleanedPath: "",
        relativeCandidate: null,
        escapedRoot: true,
        targetHint: decoded,
        rawFragment,
      };
    }
    return {
      cleanedPath: normalizedRoot === "." ? "" : normalizedRoot,
      relativeCandidate: null,
      escapedRoot: false,
      targetHint: decoded,
      rawFragment,
    };
  }

  const normalizedCurrent = normalizeUnicode(currentRelPath.replace(/\\/g, "/"));
  const currentFolder = normalizedCurrent
    ? path.posix.dirname(normalizedCurrent)
    : ".";
  const joined =
    currentFolder && currentFolder !== "."
      ? `${currentFolder}/${decoded}`
      : decoded;
  const normalizedRelative = path.posix.normalize(joined);

  if (normalizedRelative === ".." || normalizedRelative.startsWith("../")) {
    return {
      cleanedPath: "",
      relativeCandidate: null,
      escapedRoot: true,
      targetHint: decoded,
      rawFragment,
    };
  }

  const normalizedRaw = path.posix.normalize(decoded);
  return {
    cleanedPath: normalizedRaw === "." ? "" : normalizedRaw,
    relativeCandidate: normalizedRelative === "." ? null : normalizedRelative,
    escapedRoot: false,
    targetHint: decoded,
    rawFragment,
  };
}

function getLowerNoteMap(
  notesBySlug: Record<string, ObsidianNote>
): Map<string, ObsidianNote> {
  let map = lowerNotesCache.get(notesBySlug);
  if (!map) {
    map = new Map<string, ObsidianNote>();
    const sorted = Object.values(notesBySlug).sort((a, b) =>
      a.slug.localeCompare(b.slug)
    );
    for (const note of sorted) {
      const slugLower = note.slug.toLowerCase();
      if (!map.has(slugLower)) {
        map.set(slugLower, note);
      }
      const stemLower = normalizeUnicode(
        stripMdExtension(note.filePath)
      ).toLowerCase();
      if (!map.has(stemLower)) {
        map.set(stemLower, note);
      }
    }
    lowerNotesCache.set(notesBySlug, map);
  }
  return map;
}

function findRelativeNote(
  candidatePath: string,
  notesBySlug: Record<string, ObsidianNote>
): ObsidianNote | null {
  const stem = stripMdExtension(candidatePath);
  if (!stem) return null;

  if (Object.hasOwn(notesBySlug, stem)) {
    return notesBySlug[stem];
  }

  if (stem.toLowerCase().endsWith("/index")) {
    const folderSlug = stem.slice(0, -"/index".length);
    if (
      Object.hasOwn(notesBySlug, folderSlug) &&
      normalizeUnicode(stripMdExtension(notesBySlug[folderSlug].filePath)) ===
        stem
    ) {
      return notesBySlug[folderSlug];
    }
  }

  return getLowerNoteMap(notesBySlug).get(stem.toLowerCase()) ?? null;
}

function findRelativeCanvas(
  candidatePath: string,
  canvasesBySlug: Record<string, ObsidianCanvas>
): ObsidianCanvas | null {
  if (!candidatePath.toLowerCase().endsWith(".canvas")) {
    return null;
  }
  if (Object.hasOwn(canvasesBySlug, candidatePath)) {
    return canvasesBySlug[candidatePath];
  }
  const lower = candidatePath.toLowerCase();
  for (const key of Object.keys(canvasesBySlug).sort()) {
    if (key.toLowerCase() === lower) {
      return canvasesBySlug[key];
    }
  }
  return null;
}

function getLowerAssetMap(
  assetsByName: Record<string, string>
): Map<string, string> {
  let map = lowerAssetsCache.get(assetsByName);
  if (!map) {
    map = new Map<string, string>();
    for (const key of Object.keys(assetsByName).sort()) {
      const lower = key.toLowerCase();
      if (!map.has(lower)) {
        map.set(lower, assetsByName[key]);
      }
    }
    lowerAssetsCache.set(assetsByName, map);
  }
  return map;
}

function lookupAssetCandidate(
  assetsByName: Record<string, string>,
  candidate: string
): string | null {
  if (!candidate) return null;
  if (Object.hasOwn(assetsByName, candidate)) {
    return assetsByName[candidate];
  }
  return getLowerAssetMap(assetsByName).get(candidate.toLowerCase()) ?? null;
}

function resolveAssetFromParsed(
  parsed: ParsedTarget,
  index: Pick<VaultIndex, "assetsByName">
): string | null {
  if (parsed.escapedRoot || !parsed.cleanedPath) {
    return null;
  }

  if (parsed.relativeCandidate) {
    const relMatch = lookupAssetCandidate(
      index.assetsByName,
      parsed.relativeCandidate
    );
    if (relMatch !== null) {
      return relMatch;
    }
  }

  const cleanedMatch = lookupAssetCandidate(
    index.assetsByName,
    parsed.cleanedPath
  );
  if (cleanedMatch !== null) {
    return cleanedMatch;
  }

  const baseName = path.posix.basename(parsed.cleanedPath);
  return lookupAssetCandidate(index.assetsByName, baseName);
}

/**
 * Resolves an asset reference relative to `currentRelPath`, returning the
 * vault-relative asset path or `null` when absent or escaping the vault root.
 */
export function tryResolveAssetPath(
  rawTarget: string,
  currentRelPath: string,
  index: Pick<VaultIndex, "assetsByName">
): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.startsWith("#") || isExternalUrl(trimmed)) {
    return null;
  }

  return resolveAssetFromParsed(parseTarget(trimmed, currentRelPath), index);
}

/**
 * Resolves a Markdown link URL relative to `currentRelPath` against `index`,
 * checking relative note/canvas/asset candidates before vault-wide fallbacks.
 */
export function resolveMarkdownTarget(
  rawUrl: string,
  currentRelPath: string,
  index: VaultIndex
): ResolvedMarkdownTarget {
  const trimmed = rawUrl.trim();
  if (trimmed === "" || trimmed.startsWith("#")) {
    const heading = normalizeUnicode(
      safeDecodeURIComponent(trimmed.slice(1)).trim()
    );
    return { kind: "hash", heading };
  }

  if (isExternalUrl(trimmed)) {
    return { kind: "external" };
  }

  const parsed = parseTarget(trimmed, currentRelPath);
  if (parsed.escapedRoot || !parsed.cleanedPath) {
    return { kind: "unresolved", targetHint: parsed.targetHint };
  }

  const decodedHeading = parsed.rawFragment
    ? normalizeUnicode(safeDecodeURIComponent(parsed.rawFragment).trim())
    : "";
  const heading = decodedHeading.length > 0 ? decodedHeading : undefined;

  if (parsed.relativeCandidate) {
    const relCanvas = findRelativeCanvas(
      parsed.relativeCandidate,
      index.canvasesBySlug
    );
    if (relCanvas) {
      return { kind: "canvas", canvas: relCanvas };
    }

    const relNote = findRelativeNote(
      parsed.relativeCandidate,
      index.notesBySlug
    );
    if (relNote) {
      return heading
        ? { kind: "note", note: relNote, heading }
        : { kind: "note", note: relNote };
    }
  }

  const fallbackCanvas = resolveCanvasLink(parsed.cleanedPath, index);
  if (fallbackCanvas) {
    return { kind: "canvas", canvas: fallbackCanvas };
  }

  const { note: fallbackNote } = resolveWikiLink(parsed.cleanedPath, index);
  if (fallbackNote) {
    return heading
      ? { kind: "note", note: fallbackNote, heading }
      : { kind: "note", note: fallbackNote };
  }

  const assetPath = resolveAssetFromParsed(parsed, index);
  if (assetPath !== null) {
    const fragment =
      parsed.rawFragment.length > 0 ? `#${parsed.rawFragment}` : "";
    return { kind: "asset", assetPath, fragment };
  }

  return { kind: "unresolved", targetHint: parsed.targetHint };
}
