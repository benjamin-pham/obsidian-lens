import { processGlobal } from "./process-global";
import type { ObsidianCanvas, ObsidianNote } from "./types";
import {
  buildNoteExcerpt,
  countNoteStats,
  extractInlineTags,
  extractLinksFromMarkdown,
  extractUnlinkedSearchLines,
  normalizeFrontmatterRecord,
  normalizeUnicode,
  parseFrontmatter,
  publicFrontmatter,
  parseStringList,
  stripMdExtension,
  stripObsidianComments,
  type LinkKind,
} from "./vault-text";

export type { LinkKind };

export interface ExtractedLink {
  target: string;
  lineText: string;
  matchedText?: string;
  kind?: LinkKind;
}

export interface NoteEntry {
  kind: "note";
  relPath: string;
  note: ObsidianNote;
  links: ExtractedLink[];
  mentionTokens: ReadonlySet<string>;
}

export interface CanvasEntry {
  kind: "canvas";
  relPath: string;
  canvas: ObsidianCanvas;
}

export interface AssetEntry {
  kind: "asset";
  relPath: string;
  /** On-disk relative path when it differs from `relPath` (e.g. NFD names). */
  diskPath?: string;
}

export type VaultEntry = NoteEntry | CanvasEntry | AssetEntry;
export type VaultEntryKind = VaultEntry["kind"];

export function classifyVaultPath(relPath: string): VaultEntryKind {
  const lower = relPath.toLowerCase();
  if (lower.endsWith(".md")) return "note";
  if (lower.endsWith(".canvas")) return "canvas";
  return "asset";
}

const WORD_RUN = /[\p{L}\p{N}_]+/gu;
const ASCII_WORD_RUN = /[a-z0-9_]+/g;
const ASCII_ONLY = /^[\x00-\x7f]*$/;
const COMBINING_YPOGEGRAMMENI = "\u0345";

/**
 * Case-fold a word token the way the mention regex (`iu`, simple case
 * folding) sees it. Per code point lower(upper(lower(c))) is constant on every
 * regex case-equivalence class (ſ~s, ς~σ~Σ, ẞ~ß); plain toLowerCase is not.
 */
function foldToken(token: string): string {
  if (ASCII_ONLY.test(token)) return token.toLowerCase();
  let out = "";
  for (const c of token) out += c.toLowerCase().toUpperCase().toLowerCase();
  return out;
}

/**
 * Folded word tokens of `text`, for the unlinked-mention pre-filter.
 * U+0345 is the one char whose word-ness changes under case folding, so
 * callers must treat text containing it via `hasCombiningYpogegrammeni`.
 */
export function tokenizeForMentions(text: string): Set<string> {
  const set = new Set<string>();
  if (ASCII_ONLY.test(text)) {
    // ASCII: word runs are [A-Za-z0-9_]+ and the fold is plain lowercasing,
    // which keeps every char's class, so lowercase once and split.
    const runs = text.toLowerCase().match(ASCII_WORD_RUN);
    if (runs) for (const run of runs) set.add(run);
    return set;
  }
  const runs = text.match(WORD_RUN);
  if (runs) for (const run of runs) set.add(foldToken(run));
  return set;
}

export function hasCombiningYpogegrammeni(text: string): boolean {
  return text.includes(COMBINING_YPOGEGRAMMENI);
}

/** Parse-time mention data of a note: token set (no lines are retained). */
export interface NoteMentionInfo {
  /**
   * Folded tokens of the searchable lines. They must come from the lines, not
   * the raw text: comment stripping can join words ("foo%%x%%bar") and link
   * removal can split them, so raw tokens would not be a sound superset.
   */
  tokens: ReadonlySet<string>;
  /** Contains U+0345: tokenization cannot be trusted, always a candidate. */
  hasU0345: boolean;
}

/**
 * Filled by parseVaultEntry for every note it creates, so unlinked-mention
 * queries reuse the parse-time tokens. Keyed by the note object: a note
 * shared between snapshots keeps its entry.
 */
const noteMentionInfo = processGlobal(
  "noteMentionInfo",
  () => new WeakMap<ObsidianNote, NoteMentionInfo>()
);

export function getParsedMentionInfo(note: ObsidianNote): NoteMentionInfo | undefined {
  return noteMentionInfo.get(note);
}

/** Mention info computed from already extracted searchable lines. */
function mentionInfoFromLines(lines: string[]): NoteMentionInfo {
  const text = lines.join("\n");
  return { tokens: tokenizeForMentions(text), hasU0345: hasCombiningYpogegrammeni(text) };
}

/** compareVaultPaths on paths already split at "/". */
export function compareSegments(as: readonly string[], bs: readonly string[]): number {
  const n = Math.min(as.length, bs.length);
  for (let i = 0; i < n; i++) {
    const c = as[i].localeCompare(bs[i]);
    if (c !== 0) return c;
  }
  return as.length - bs.length;
}

/** Segment-wise localeCompare, matching the depth-first scan order. */
export function compareVaultPaths(a: string, b: string): number {
  return compareSegments(a.split("/"), b.split("/"));
}

const warnedInvalidFrontmatter = new Set<string>();

function isDraft(data: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(data)) {
    if (key.toLowerCase() !== "draft") continue;
    if (value === true) return true;
    if (typeof value === "string" && value.trim().toLowerCase() === "true") return true;
  }
  return false;
}

function parseNote(relPath: string, rawFile: string): NoteEntry | null {
  const { data, content, parseError } = parseFrontmatter(rawFile);

  if (parseError) {
    if (!warnedInvalidFrontmatter.has(relPath)) {
      warnedInvalidFrontmatter.add(relPath);
      console.warn(`[vault] skipping note with invalid frontmatter: ${relPath}`);
    }
    return null;
  }
  // Parsed fine: forget an earlier warning so breaking it again warns again.
  warnedInvalidFrontmatter.delete(relPath);

  if (isDraft(data)) {
    return null;
  }

  const stem = normalizeUnicode(stripMdExtension(relPath));
  const parts = stem.split("/");
  const fileName = parts[parts.length - 1];
  const isSubfolderIndex = parts.length > 1 && fileName.toLowerCase() === "index";

  const slug = isSubfolderIndex ? parts.slice(0, -1).join("/") : stem;
  const defaultTitle = isSubfolderIndex ? parts[parts.length - 2] : fileName;
  const title =
    typeof data.title === "string" && data.title.trim().length > 0
      ? normalizeUnicode(data.title.trim())
      : defaultTitle;

  const frontmatterTags = parseStringList(data.tags ?? data.tag, true);
  const tags = [...frontmatterTags];
  for (const tag of extractInlineTags(content)) {
    if (!tags.includes(tag)) {
      tags.push(tag);
    }
  }

  const aliases = parseStringList(data.aliases ?? data.alias, false);
  const description =
    typeof data.description === "string" && data.description.trim().length > 0
      ? normalizeUnicode(data.description.trim())
      : undefined;
  const frontmatter = normalizeFrontmatterRecord(publicFrontmatter(data));
  const { wordCount, charCount } = countNoteStats(content);

  const note: ObsidianNote = {
    slug,
    filePath: relPath,
    title,
    tags,
    aliases,
    rawContent: content,
    excerpt: buildNoteExcerpt(content),
    ...(description !== undefined ? { description } : {}),
    frontmatter,
    wordCount,
    charCount,
  };

  const mention = mentionInfoFromLines(extractUnlinkedSearchLines(content));
  noteMentionInfo.set(note, mention);

  return {
    kind: "note",
    relPath,
    note,
    links: extractLinksFromMarkdown(stripObsidianComments(content)),
    mentionTokens: mention.tokens,
  };
}

export function parseVaultEntry(
  relPath: string,
  content: string | null,
  diskPath?: string
): VaultEntry | null {
  const kind = classifyVaultPath(relPath);
  if (kind === "asset") {
    return diskPath !== undefined && diskPath !== relPath
      ? { kind: "asset", relPath, diskPath }
      : { kind: "asset", relPath };
  }
  const text = content ?? "";
  if (kind === "note") {
    return parseNote(relPath, text);
  }
  const baseName = relPath.slice(relPath.lastIndexOf("/") + 1);
  return {
    kind: "canvas",
    relPath,
    canvas: {
      slug: relPath,
      filePath: relPath,
      title: normalizeUnicode(baseName.replace(/\.canvas$/i, "")),
      rawJson: text,
    },
  };
}
