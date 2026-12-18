import { createHash } from "node:crypto";
import path from "node:path";
import matter from "gray-matter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import remarkWikiLink from "remark-wiki-link";
import { unified } from "unified";

const MAX_EXCERPT_LENGTH = 180;
const ASCII_ONLY_TEXT = /^[\x00-\x7f]*$/;

export function normalizeUnicode(value: string): string {
  return value.normalize("NFC");
}

export function stripMdExtension(value: string): string {
  return value.replace(/\.md$/i, "");
}

export function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseStringList(value: unknown, stripHashPrefix = false): string[] {
  const items: string[] = [];

  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === "string" || typeof item === "number") {
        items.push(String(item));
      }
    }
  } else if (typeof value === "string") {
    for (const part of value.split(",")) {
      items.push(part);
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of items) {
    let cleaned = normalizeUnicode(raw.trim());
    if (stripHashPrefix && cleaned.startsWith("#")) {
      cleaned = cleaned.slice(1).trim();
    }
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }

  return result;
}

export function buildNoteExcerpt(rawContent: string): string {
  const withoutComments = stripObsidianComments(rawContent);
  const withoutCodeBlocks = withoutComments.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ");
  const plain = withoutCodeBlocks
    .replace(/!\[\[[^\]]+\]\]/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (plain.length <= MAX_EXCERPT_LENGTH) {
    return plain;
  }
  return `${plain.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…`;
}

export function normalizeFrontmatterValue(value: unknown): unknown {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return "";
    }
    const iso = value.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso;
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeFrontmatterValue(item))
      .filter((item) => item !== undefined);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (val !== undefined) {
        const normalized = normalizeFrontmatterValue(val);
        if (normalized !== undefined) {
          out[key] = normalized;
        }
      }
    }
    return out;
  }
  return value;
}

export function normalizeFrontmatterRecord(
  data: Record<string, unknown>
): Record<string, unknown> {
  const result = normalizeFrontmatterValue(data);
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return result as Record<string, unknown>;
  }
  return {};
}
/** First index >= `from` of `a` or `b` in `line`, or `line.length`. */
function nextSpecialIndex(line: string, from: number, a: string, b: string): number {
  const ia = line.indexOf(a, from);
  const ib = b ? line.indexOf(b, from) : -1;
  if (ia === -1) return ib === -1 ? line.length : ib;
  return ib === -1 || ia < ib ? ia : ib;
}

/**
 * Syntax plugins shared by the renderer (`parser.ts`) and the comment
 * stripper, so both agree on what is code. A list, not a processor: a frozen
 * processor cannot take further `.use()` calls.
 */
export const markdownSyntaxPlugins = [remarkGfm, remarkMath] as const;

/**
 * The stripper must see the text exactly as parser.ts tokenizes it: every
 * micromark syntax extension in the parser chain (anything that changes
 * tokenization, not just tree transforms) must also be here, and every
 * pre-parse text rewrite parser.ts applies (today: embed replacement, see
 * `findEmbedSpans`/`maskEmbeds`) must be mirrored before parsing, or the
 * stripper and the renderer disagree on what is code. remarkWikiLink is added
 * separately because its other options (permalinks, hrefTemplate) only shape
 * the output; aliasDivider must match parser.ts.
 */
const commentCodeModel = unified()
  .use(remarkParse)
  .use([...markdownSyntaxPlugins])
  .use(remarkWikiLink, { aliasDivider: "|" })
  .freeze();

// Only code protects `%%`. Math does not: remark-math pairs `$` without
// flanking rules (`$5 %%x%% $10`), `%` starts a TeX comment anyway, and the
// comment syntax must win over math.
const CODE_NODE_TYPES = new Set(["code", "inlineCode"]);
const STRIP_CACHE_LIMIT = 2000;
const stripCache = new Map<string, string>();

interface SyntaxNode {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: SyntaxNode[];
}

/**
 * `[start, end)` offsets of every code node. A fenced block's opening line is
 * left out: its info string is rendered (language attribute, pretty-code
 * title), so only the body below it is code.
 */
function collectCodeRanges(
  text: string,
  node: SyntaxNode,
  ranges: Array<[number, number]>
): void {
  if (CODE_NODE_TYPES.has(node.type)) {
    let start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    if (node.type === "code" && (text[start] === "`" || text[start] === "~")) {
      const newline = text.indexOf("\n", start);
      start = newline === -1 || newline >= end ? end : newline + 1;
    }
    if (start < end) ranges.push([start, end]);
    return;
  }
  for (const child of node.children ?? []) collectCodeRanges(text, child, ranges);
}

/**
 * `ranges` minus `holes`; both sorted by start, `holes` non-overlapping.
 * Used to drop replaced embeds from code: parser.ts renders an embed's name
 * even where the Markdown parser would see code around it.
 */
function subtractRanges(
  ranges: Array<[number, number]>,
  holes: EmbedSpan[]
): Array<[number, number]> {
  if (holes.length === 0) return ranges;
  const out: Array<[number, number]> = [];
  for (const [rangeStart, rangeEnd] of ranges) {
    let start = rangeStart;
    for (const hole of holes) {
      if (hole.end <= start || hole.start >= rangeEnd) continue;
      if (hole.start > start) out.push([start, hole.start]);
      start = Math.max(start, hole.end);
    }
    if (start < rangeEnd) out.push([start, rangeEnd]);
  }
  return out;
}

/** Index of the next `%%` at or after `from` that is not inside a code range. */
function nextCommentMarker(
  text: string,
  from: number,
  ranges: Array<[number, number]>,
  cursor: { i: number }
): number {
  let at = text.indexOf("%%", from);
  while (at !== -1) {
    while (cursor.i < ranges.length && ranges[cursor.i][1] <= at) cursor.i++;
    const range = ranges[cursor.i];
    if (range === undefined || at < range[0]) return at;
    at = text.indexOf("%%", range[1]);
  }
  return -1;
}

/** Embed syntax shared with parser.ts (`resolveEmbedReplacement`). */
export const IMAGE_EXTENSIONS = new Set([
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

export function splitEmbedInner(rawInner: string): {
  rawTarget: string;
  rawAlias?: string;
} {
  const pipeIndex = rawInner.indexOf("|");
  if (pipeIndex === -1) {
    return { rawTarget: rawInner.trim() };
  }
  return {
    rawTarget: rawInner.slice(0, pipeIndex).trim(),
    rawAlias: rawInner.slice(pipeIndex + 1).trim(),
  };
}

export function getAssetExtension(rawTarget: string): string {
  const targetWithoutHash = rawTarget.split("#")[0].trim();
  return path.posix.extname(targetWithoutHash).toLowerCase();
}

export interface EmbedSpan {
  /** Offset of `![[` in the text. */
  start: number;
  /** Offset just past `]]`. */
  end: number;
  /** Text between `![[` and `]]`. */
  inner: string;
}

/**
 * The `![[...]]` embeds that parser.ts replaces before Markdown parsing, in
 * document order. This IS the recognition rule `preprocessEmbeds` uses (it
 * calls this function), so the comment stripper can mirror that pre-parse
 * rewrite exactly. Lines inside fenced blocks are skipped; on other lines,
 * text inside a backtick pair on the same line is skipped, and an embed that
 * contains a backtick never matches. Expects LF line endings.
 */
export function findEmbedSpans(text: string): EmbedSpan[] {
  const spans: EmbedSpan[] = [];
  const embedPattern = /!\[\[([^\]\r\n]+)\]\]/g;
  const scanSegment = (segStart: number, segEnd: number) => {
    const segment = text.slice(segStart, segEnd);
    embedPattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = embedPattern.exec(segment)) !== null) {
      const start = segStart + match.index;
      spans.push({ start, end: start + match[0].length, inner: match[1] });
    }
  };

  let activeFenceChar: string | null = null;
  let activeFenceLen = 0;
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    const trimmedStart = line.replace(/^ {0,3}/, "");

    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
    } else {
      const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
      if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
        activeFenceChar = openFence[1][0];
        activeFenceLen = openFence[1].length;
      } else if (line.includes("![[")) {
        // Embeds are only matched between backtick runs; a same-line
        // backtick pair is skipped as inline code.
        let cursor = 0;
        while (cursor < line.length) {
          const tickIndex = line.indexOf("`", cursor);
          if (tickIndex === -1) {
            scanSegment(lineStart + cursor, lineEnd);
            break;
          }
          if (tickIndex > cursor) scanSegment(lineStart + cursor, lineStart + tickIndex);
          let tickCount = 0;
          while (tickIndex + tickCount < line.length && line[tickIndex + tickCount] === "`") {
            tickCount++;
          }
          const closeIndex = line.indexOf("`".repeat(tickCount), tickIndex + tickCount);
          if (closeIndex !== -1) {
            const afterClose = closeIndex + tickCount;
            if (afterClose >= line.length || line[afterClose] !== "`") {
              cursor = afterClose;
              continue;
            }
          }
          cursor = tickIndex + tickCount;
        }
      }
    }
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return spans;
}

/**
 * Same-length stand-in for what `resolveEmbedReplacement` in parser.ts puts in
 * place of an embed: an image embed becomes `![alt](url)`, anything else an
 * alphanumeric placeholder token. The shape matters, not the exact URL: an
 * image ends in `)` (so e.g. a following `http://` is still an autolink) and
 * its alt text is parsed as Markdown. The alt is copied from the alias, or the
 * target's base name when there is none (parser.ts uses the RESOLVED asset's
 * base name there; only the characters, not the length, could differ).
 */
function embedStandIn(span: EmbedSpan): string {
  const length = span.end - span.start;
  const { rawTarget, rawAlias } = splitEmbedInner(span.inner);
  if (!IMAGE_EXTENSIONS.has(getAssetExtension(rawTarget))) return "X".repeat(length);
  const isDimensionAlias = typeof rawAlias === "string" && /^\d+(x\d+)?$/i.test(rawAlias);
  const altBase =
    rawAlias && !isDimensionAlias ? rawAlias : path.posix.basename(rawTarget.split("#")[0]);
  const safeAlt = altBase.replace(/[\[\]]/g, "");
  const alt = (isDimensionAlias ? `${safeAlt}|${rawAlias}` : safeAlt).slice(0, length - 5);
  return `![${alt}](${"X".repeat(length - 5 - alt.length)})`;
}

/**
 * The text the Markdown parser actually sees in parser.ts: every replaced
 * embed becomes its same-length stand-in, so offsets still line up with `text`.
 */
function maskEmbeds(text: string, spans: EmbedSpan[]): string {
  let out = "";
  let pos = 0;
  for (const span of spans) {
    out += text.slice(pos, span.start) + embedStandIn(span);
    pos = span.end;
  }
  return out + text.slice(pos);
}

/** One pass: drop every `%%` pair that is outside code in `text`'s own parse. */
function stripWithCodeModel(text: string, maskEmbedSpans: boolean): string {
  const embeds = maskEmbedSpans && text.includes("![[") ? findEmbedSpans(text) : [];
  const masked = embeds.length === 0 ? text : maskEmbeds(text, embeds);
  const codeRanges: Array<[number, number]> = [];
  collectCodeRanges(masked, commentCodeModel.parse(masked) as SyntaxNode, codeRanges);
  codeRanges.sort((a, b) => a[0] - b[0]);
  const ranges = subtractRanges(codeRanges, embeds);

  const cursor = { i: 0 };
  let out = "";
  let pos = 0;
  for (;;) {
    const open = nextCommentMarker(text, pos, ranges, cursor);
    if (open === -1) return out + text.slice(pos);
    out += text.slice(pos, open);
    const close = nextCommentMarker(text, open + 2, ranges, cursor);
    // Unclosed comment: fail closed and drop everything after it.
    if (close === -1) return out;
    pos = close + 2;
  }
}

const MAX_STRIP_PASSES = 8;

/**
 * Repeats the pass until no `%%` outside code is left. Code ranges are
 * computed on the text being cut, but removing a comment can change how the
 * remainder parses (a fence closer, a lazy continuation or an autolink that
 * now swallows a backtick), turning a `%%` that was code into plain text. The
 * renderer parses the STRIPPED text, so only a fixed point is safe: then every
 * remaining `%%` is code in the very text the renderer gets. Each pass that
 * changes anything removes at least 2 characters, so this terminates; past
 * the cap it fails closed from the first remaining `%%`.
 */
function stripToFixedPoint(text: string, maskEmbedSpans: boolean): string {
  let current = text;
  for (let pass = 0; pass < MAX_STRIP_PASSES; pass++) {
    const next = stripWithCodeModel(current, maskEmbedSpans);
    if (next === current || !next.includes("%%")) return next;
    current = next;
  }
  const first = current.indexOf("%%");
  return first === -1 ? current : current.slice(0, first);
}

export interface StripCommentsOptions {
  /**
   * Model `![[...]]` embeds as parser.ts replaces them (default `true`). Pass
   * `false` for text that has already been through embed replacement: the
   * renderer never replaces embeds again, so any `![[...]]` left there (the
   * maxEmbeds fallback re-creates it from `!![[...]]`) is plain Markdown.
   */
  maskEmbeds?: boolean;
}

/**
 * Strips Obsidian `%%...%%` comments (inline and multiline). What counts as
 * code (fenced/indented blocks, inline code) is decided by the same remark
 * parser and syntax extensions the renderer uses, so `%%` inside code is
 * kept and a comment is never mistaken for code. An unclosed `%%` removes the
 * rest of the text. CRLF becomes LF.
 */
export function stripObsidianComments(
  rawContent: string,
  options: StripCommentsOptions = {}
): string {
  const maskEmbedSpans = options.maskEmbeds ?? true;
  const text = rawContent.includes("\r") ? rawContent.replace(/\r\n/g, "\n") : rawContent;
  if (!text.includes("%%")) return text;

  const key = (maskEmbedSpans ? "e:" : "p:") + createHash("sha1").update(text).digest("hex");
  const cached = stripCache.get(key);
  if (cached !== undefined) {
    // Refresh recency.
    stripCache.delete(key);
    stripCache.set(key, cached);
    return cached;
  }
  const result = stripToFixedPoint(text, maskEmbedSpans);
  stripCache.set(key, result);
  if (stripCache.size > STRIP_CACHE_LIMIT) {
    stripCache.delete(stripCache.keys().next().value as string);
  }
  return result;
}

/**
 * Blanks embeds, wiki-links, bare URLs and markdown links (in this order).
 * Every pattern needs "[" or "://", and each replacement inserts a space, so
 * it can never create either: lines without them are returned unchanged.
 */
function removeLinksAndUrls(line: string): string {
  const hasBracket = line.includes("[");
  const hasUrl = line.includes("://");
  if (!hasBracket && !hasUrl) return line;
  let out = line;
  if (hasBracket) {
    out = out.replace(/!\[\[[^\]]+\]\]/g, " ").replace(/\[\[[^\]]+\]\]/g, " ");
  }
  if (hasUrl) out = out.replace(/https?:\/\/[^\s)]+/gi, " ");
  if (hasBracket) out = out.replace(/\[[^\]]*\]\([^)]*\)/g, " ");
  return out;
}

/**
 * Extracts valid Obsidian inline `#tags` (including `#nested/tags` and Unicode)
 * while ignoring code blocks, inline code, comments, URLs, and purely numeric `#123`.
 */
export function extractInlineTags(rawContent: string): string[] {
  const withoutComments = stripObsidianComments(rawContent);
  const lines = withoutComments.split(/\r?\n/);
  const tags: string[] = [];
  const seen = new Set<string>();

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    // A tag needs "#", and masking/replacing below never introduces one.
    if (!line.includes("#")) {
      continue;
    }

    const masked = removeLinksAndUrls(maskInlineCode(line));

    const tagPattern = /(^|[\s([{\-*_=~])#([\p{L}\p{N}_/-]+)/gu;
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(masked)) !== null) {
      const rawTag = normalizeUnicode(match[2].replace(/\/+$/, ""));
      if (!rawTag || /^\d+$/.test(rawTag)) {
        continue;
      }
      if (!/[\p{L}_]/u.test(rawTag)) {
        continue;
      }
      if (!seen.has(rawTag)) {
        seen.add(rawTag);
        tags.push(rawTag);
      }
    }
  }

  return tags;
}

function isAsciiAlnum(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
  );
}

/**
 * Number of matches of /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*\/gu in ASCII
 * text, where \p{L}/\p{N} are exactly [A-Za-z0-9] and "’" cannot occur. A
 * word continues across "'" or "-" only when an alnum follows, as the regex.
 */
export function countAsciiWords(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (isAsciiAlnum(code)) {
      if (!inWord) {
        inWord = true;
        count++;
      }
    } else if (inWord && (code === 39 || code === 45) && isAsciiAlnum(text.charCodeAt(i + 1))) {
      // joiner inside a word: the next char continues it
    } else {
      inWord = false;
    }
  }
  return count;
}

/**
 * Computes word and character counts for a note after stripping Obsidian comments.
 */
export function countNoteStats(rawContent: string): {
  wordCount: number;
  charCount: number;
} {
  const clean = stripObsidianComments(rawContent).trim();
  if (!clean) {
    return { wordCount: 0, charCount: 0 };
  }
  let wordCount: number;
  if (ASCII_ONLY_TEXT.test(clean)) {
    wordCount = countAsciiWords(clean);
  } else {
    const words = clean.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
    wordCount = words ? words.length : 0;
  }
  return {
    wordCount,
    charCount: clean.replace(/\r?\n/g, "").length,
  };
}

const FORBIDDEN_ENGINE = (): never => {
  throw new Error("non-YAML frontmatter engine is disabled");
};
const FRONTMATTER_ENGINES = {
  js: FORBIDDEN_ENGINE,
  javascript: FORBIDDEN_ENGINE,
  coffee: FORBIDDEN_ENGINE,
  coffeescript: FORBIDDEN_ENGINE,
  cson: FORBIDDEN_ENGINE,
};

export function parseFrontmatter(rawFile: string): {
  data: Record<string, unknown>;
  content: string;
  parseError: boolean;
} {
  const fence = /^---([^\r\n]*)\r?\n/.exec(rawFile);
  if (fence) {
    const token = fence[1].trim().toLowerCase();
    if (token !== "" && token !== "yaml") {
      return { data: {}, content: rawFile, parseError: true };
    }
  }
  try {
    const parsed = matter(rawFile, { engines: FRONTMATTER_ENGINES });
    return {
      data: (parsed.data ?? {}) as Record<string, unknown>,
      content: parsed.content,
      parseError: false,
    };
  } catch {
    return { data: {}, content: rawFile, parseError: true };
  }
}

/** Drops draft markers and underscore-prefixed (private) keys. */
export function publicFrontmatter(
  data: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.toLowerCase() === "draft" || key.startsWith("_")) continue;
    out[key] = value;
  }
  return out;
}

export function maskInlineCode(line: string): string {
  if (!line.includes("`")) return line;
  let result = "";
  let i = 0;

  while (i < line.length) {
    if (line[i] === "`") {
      let tickCount = 0;
      while (i + tickCount < line.length && line[i + tickCount] === "`") {
        tickCount++;
      }

      const closingDelimiter = "`".repeat(tickCount);
      const closeIndex = line.indexOf(closingDelimiter, i + tickCount);
      if (closeIndex !== -1) {
        // Ensure closing delimiter is exact tickCount (not part of a longer run)
        const afterClose = closeIndex + tickCount;
        if (afterClose >= line.length || line[afterClose] !== "`") {
          result += " ".repeat(afterClose - i);
          i = afterClose;
          continue;
        }
      }

      result += closingDelimiter;
      i += tickCount;
    } else {
      // Plain text up to the next backtick is copied in one piece.
      const next = nextSpecialIndex(line, i + 1, "`", "");
      result += line.slice(i, next);
      i = next;
    }
  }

  return result;
}

const LIST_ITEM_START = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:\s|$)/;
const INDENTED_CODE_LINE = /^(?: {4}|\t)/;

/** Yields each line outside fenced and indented code blocks, with its inline code masked. */
function* proseLines(rawContent: string): Generator<{ line: string; masked: string }> {
  const lines = rawContent.split(/\r?\n/);

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let prevBlank = true;
  let inIndentedCode = false;
  let inList = false;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");

    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
        prevBlank = true;
        inIndentedCode = false;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence) {
      const fence = openFence[1];
      const infoString = openFence[2];
      // Backtick info strings cannot contain backticks in CommonMark
      if (!(fence[0] === "`" && infoString.includes("`"))) {
        activeFenceChar = fence[0] as "`" | "~";
        activeFenceLen = fence.length;
        inList = false;
        inIndentedCode = false;
        continue;
      }
    }

    if (line.trim().length === 0) {
      prevBlank = true;
      continue;
    }

    if (INDENTED_CODE_LINE.test(line)) {
      if (inIndentedCode || (prevBlank && !inList)) {
        inIndentedCode = true;
        prevBlank = false;
        continue;
      }
    } else {
      inIndentedCode = false;
      if (LIST_ITEM_START.test(line)) {
        inList = true;
      } else if (prevBlank) {
        inList = false;
      }
    }

    prevBlank = false;
    yield { line, masked: maskInlineCode(line) };
  }
}

function stripInlineFormatting(text: string): string {
  return text
    .replace(/\*\*|__|~~|==|`/g, "")
    .replace(/\*+/g, "")
    .replace(/(^|[^\p{L}\p{N}])_+|_+([^\p{L}\p{N}]|$)/gu, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1");
}

function wikiLinkDisplayText(rawInner: string): string {
  const pipeIndex = rawInner.indexOf("|");
  if (pipeIndex !== -1) {
    const alias = rawInner.slice(pipeIndex + 1).trim();
    if (alias.length > 0) return stripInlineFormatting(alias);
  }
  const beforePipe = (pipeIndex !== -1 ? rawInner.slice(0, pipeIndex) : rawInner).trim();
  const hashIndex = beforePipe.indexOf("#");
  if (hashIndex !== -1) {
    const notePart = beforePipe.slice(0, hashIndex).trim();
    const headingPart = beforePipe.slice(hashIndex + 1).trim();
    return stripInlineFormatting(notePart || headingPart);
  }
  return stripInlineFormatting(beforePipe);
}

const MARKDOWN_INLINE_LINK_OR_IMAGE = new RegExp(
  String.raw`(!?)\[([^\[\]\r\n]*)\]` +
    String.raw`\(\s*(?:<[^<>\r\n]*>|(?:[^\s()<>]|\([^\s()<>]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)`,
  "g"
);

export function stripMarkdownForExcerpt(line: string): string {
  let text = line
    .replace(/!\[\[[^\]\r\n]+\]\]/g, " ")
    .replace(/\[\[([^\]\r\n]+)\]\]/g, (_, inner: string) => wikiLinkDisplayText(inner));

  // Two passes handle wrapped image links like `[![Alt](img.png)](note.md)`.
  for (let pass = 0; pass < 2; pass++) {
    const next = text
      .replace(
        MARKDOWN_INLINE_LINK_OR_IMAGE,
        (_, _bang: string, label: string) => label
      )
      .replace(/\[([^\[\]\r\n]+)\]\[[^\]\r\n]*\]/g, "$1");
    if (next === text) break;
    text = next;
  }

  text = text
    .replace(/^\s*(?:>+\s+)+/, "")
    .replace(/^\s*#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, "");

  if (/^\s*\|.*\|\s*$/.test(text)) {
    text = text
      .replace(/^\s*\|\s*|\s*\|\s*$/g, "")
      .replace(/\s*\|\s*/g, " · ");
  }

  return stripInlineFormatting(text).replace(/\s+/g, " ").trim();
}

function formatLineExcerpt(line: string): string {
  const lineText = stripMarkdownForExcerpt(line);
  return lineText.length <= MAX_EXCERPT_LENGTH
    ? lineText
    : `${lineText.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…`;
}

export type LinkKind = "wikilink" | "markdown";

export function extractWikiLinksFromMarkdown(rawContent: string): Array<{
  target: string;
  lineText: string;
}> {
  const results: Array<{ target: string; lineText: string }> = [];

  for (const { line, masked: maskedLine } of proseLines(rawContent)) {
    const linkPattern = /\[\[([^\]\r\n]+)\]\]/g;
    let match: RegExpExecArray | null;

    while ((match = linkPattern.exec(maskedLine)) !== null) {
      const target = match[1].trim();
      if (target.length > 0) {
        results.push({
          target,
          lineText: formatLineExcerpt(line),
        });
      }
    }
  }

  return results;
}

// Destination: `<...>` or a bare URL allowing one level of balanced parens
// (CommonMark), then an optional title. Alternatives are disjoint (linear).
const MARKDOWN_LINK_SOURCE =
  String.raw`\]\(\s*(?:<([^<>\r\n]*)>|((?:[^\s()<>]|\([^\s()<>]*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)`;
const MARKDOWN_LINK_PATTERN = new RegExp(MARKDOWN_LINK_SOURCE, "g");
const MARKDOWN_LINK_AT = new RegExp(MARKDOWN_LINK_SOURCE, "y");
// Link reference definition `[label]: dest` (footnotes `[^x]:` excluded).
const LINK_REFERENCE_DEFINITION = /^ {0,3}\[((?!\^)[^\]]+)\]:\s*(?:<([^<>\r\n]*)>|(\S+))/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function normalizeRefLabel(label: string): string {
  return normalizeUnicode(label).trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeInternalMarkdownTarget(rawUrl: string): string | null {
  const url = rawUrl.trim();
  if (!url || url.startsWith("#") || url.startsWith("//") || URL_SCHEME.test(url)) {
    return null;
  }
  return url;
}

function findWikiClose(line: string, start: number): number {
  const close = line.indexOf("]", start);
  if (close !== -1 && line[close + 1] === "]") return close;
  return -1;
}

function findMatchingCloseBracket(line: string, openIndex: number): number {
  let depth = 1;
  for (let i = openIndex + 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findSimpleCloseBracket(line: string, openIndex: number): number {
  for (let i = openIndex + 1; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[") return -1;
    if (ch === "]") return i;
  }
  return -1;
}

function hasUnescapedBracket(line: string, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[" || ch === "]") return true;
  }
  return false;
}

type PendingExtractedLink =
  | {
      kind: "resolved";
      target: string;
      lineText: string;
      matchedText: string;
      linkKind: LinkKind;
    }
  | { kind: "ref"; refKey: string; lineText: string; matchedText: string };

function scanLineLinks(
  rawLine: string,
  masked: string,
  lineText: string,
  pending: PendingExtractedLink[]
): void {
  let i = 0;
  while (i < masked.length) {
    const ch = masked[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }

    if (ch === "[" && masked[i + 1] === "[") {
      const closeIndex = findWikiClose(masked, i + 2);
      if (closeIndex !== -1) {
        const target = masked.slice(i + 2, closeIndex).trim();
        if (target.length > 0) {
          pending.push({
            kind: "resolved",
            target,
            lineText,
            matchedText: wikiLinkDisplayText(rawLine.slice(i + 2, closeIndex)),
            linkKind: "wikilink",
          });
        }
        i = closeIndex + 2;
        continue;
      }
    }

    const isImage = ch === "!" && masked[i + 1] === "[";
    if (isImage || ch === "[") {
      // Allow `![[...]]` embeds to reach `[[...]]` extraction like extractWikiLinksFromMarkdown.
      if (isImage && masked[i + 2] === "[" && findWikiClose(masked, i + 3) !== -1) {
        i++;
        continue;
      }
      const openBracket = isImage ? i + 1 : i;
      const closeBracket = findMatchingCloseBracket(masked, openBracket);
      if (closeBracket === -1) {
        i = openBracket + 1;
        continue;
      }

      MARKDOWN_LINK_AT.lastIndex = closeBracket;
      const inlineMatch = MARKDOWN_LINK_AT.exec(masked);
      if (inlineMatch) {
        if (!isImage) {
          const target = normalizeInternalMarkdownTarget(
            inlineMatch[1] ?? inlineMatch[2] ?? ""
          );
          if (target !== null) {
            const matchedText = stripMarkdownForExcerpt(
              rawLine.slice(openBracket + 1, closeBracket)
            );
            pending.push({
              kind: "resolved",
              target,
              lineText,
              matchedText,
              linkKind: "markdown",
            });
          }
        }
        i = MARKDOWN_LINK_AT.lastIndex;
        continue;
      }

      if (masked[closeBracket + 1] === "[") {
        const refOpen = closeBracket + 1;
        const refClose = findSimpleCloseBracket(masked, refOpen);
        if (refClose !== -1) {
          MARKDOWN_LINK_AT.lastIndex = refClose;
          if (!MARKDOWN_LINK_AT.test(masked)) {
            if (!isImage) {
              const rawSecond = masked.slice(refOpen + 1, refClose);
              const rawLabel =
                rawSecond.length === 0
                  ? masked.slice(openBracket + 1, closeBracket)
                  : rawSecond;
              if (
                !rawLabel.trimStart().startsWith("^") &&
                !(
                  rawSecond.length === 0 &&
                  hasUnescapedBracket(masked, openBracket + 1, closeBracket)
                )
              ) {
                const refKey = normalizeRefLabel(rawLabel);
                if (refKey.length > 0) {
                  const matchedText = stripMarkdownForExcerpt(
                    rawLine.slice(openBracket + 1, closeBracket)
                  );
                  pending.push({ kind: "ref", refKey, lineText, matchedText });
                }
              }
            }
            i = refClose + 1;
            continue;
          }
        }
      }

      if (!isImage && !hasUnescapedBracket(masked, openBracket + 1, closeBracket)) {
        const rawLabel = masked.slice(openBracket + 1, closeBracket);
        if (!rawLabel.trimStart().startsWith("^")) {
          const refKey = normalizeRefLabel(rawLabel);
          if (refKey.length > 0) {
            const matchedText = stripMarkdownForExcerpt(
              rawLine.slice(openBracket + 1, closeBracket)
            );
            pending.push({ kind: "ref", refKey, lineText, matchedText });
          }
        }
        i = closeBracket + 1;
        continue;
      }

      i = openBracket + 1;
      continue;
    }

    i++;
  }
}

/**
 * Extracts `[[wikilink]]` and internal Markdown links (inline `[text](target)`
 * and reference-style `[text][ref]` / `[ref][]` / `[ref]`) from comment-stripped
 * Markdown, ignoring code blocks, inline code, images, external URLs, `#`-only
 * anchors, footnotes, and unreferenced link definitions.
 */
export function extractLinksFromMarkdown(
  rawContent: string
): Array<{ target: string; lineText: string; matchedText: string; kind: LinkKind }> {
  const definitions = new Map<string, string>();
  const pending: PendingExtractedLink[] = [];

  for (const { line, masked } of proseLines(rawContent)) {
    if (!masked.includes("[")) continue;

    const definition = LINK_REFERENCE_DEFINITION.exec(masked);
    if (definition) {
      const refKey = normalizeRefLabel(definition[1]);
      const dest = definition[2] ?? definition[3] ?? "";
      if (refKey.length > 0 && !definitions.has(refKey)) {
        definitions.set(refKey, dest);
      }
      continue;
    }

    scanLineLinks(line, masked, formatLineExcerpt(line), pending);
  }

  const results: Array<{
    target: string;
    lineText: string;
    matchedText: string;
    kind: LinkKind;
  }> = [];
  for (const item of pending) {
    if (item.kind === "resolved") {
      results.push({
        target: item.target,
        lineText: item.lineText,
        matchedText: item.matchedText,
        kind: item.linkKind,
      });
      continue;
    }
    const rawDest = definitions.get(item.refKey);
    if (rawDest === undefined) continue;
    const target = normalizeInternalMarkdownTarget(rawDest);
    if (target !== null) {
      results.push({
        target,
        lineText: item.lineText,
        matchedText: item.matchedText,
        kind: "markdown",
      });
    }
  }
  return results;
}

function pushRelativeUrl(refs: string[], rawUrl: string): void {
  const url = rawUrl.trim();
  if (!url || url.startsWith("#") || url.startsWith("//") || URL_SCHEME.test(url)) return;
  const target = url.split("#")[0].split("?")[0].trim();
  if (target) refs.push(target);
}

/**
 * Attachment references in note Markdown: `![[x]]` / `[[x]]` targets (before
 * `|` and `#`), relative URLs of `[..](u)` / `![..](u)`, and link reference
 * definitions `[r]: u` (used by `![a][r]`). URLs with a scheme,
 * protocol-relative and `#`-only links are excluded. Pass comment-stripped text
 * (`stripObsidianComments`) so commented-out references are not published.
 */
export function extractAssetRefs(markdown: string): string[] {
  const refs: string[] = [];
  for (const { masked } of proseLines(markdown)) {
    const wikiPattern = /\[\[([^\]\r\n]+)\]\]/g;
    let match: RegExpExecArray | null;
    while ((match = wikiPattern.exec(masked)) !== null) {
      const target = match[1].split("|")[0].split("#")[0].trim();
      if (target) refs.push(target);
    }
    MARKDOWN_LINK_PATTERN.lastIndex = 0;
    while ((match = MARKDOWN_LINK_PATTERN.exec(masked)) !== null) {
      pushRelativeUrl(refs, match[1] ?? match[2] ?? "");
    }
    const definition = LINK_REFERENCE_DEFINITION.exec(masked);
    if (definition) pushRelativeUrl(refs, definition[2] ?? definition[3] ?? "");
  }
  return refs;
}

export function normalizeLinkTarget(rawTarget: string): {
  notePart: string;
  heading?: string;
} {
  let cleaned = rawTarget.trim();
  if (cleaned.startsWith("[[") && cleaned.endsWith("]]")) {
    cleaned = cleaned.slice(2, -2).trim();
  }

  const pipeIndex = cleaned.indexOf("|");
  const withoutAlias =
    pipeIndex >= 0 ? cleaned.slice(0, pipeIndex).trim() : cleaned;

  const hashIndex = withoutAlias.indexOf("#");
  const rawNotePart =
    hashIndex >= 0 ? withoutAlias.slice(0, hashIndex).trim() : withoutAlias;
  const rawHeading =
    hashIndex >= 0 ? withoutAlias.slice(hashIndex + 1).trim() : "";

  const heading = rawHeading.length > 0 ? normalizeUnicode(rawHeading) : undefined;

  let notePart = safeDecodeURIComponent(rawNotePart)
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .trim();
  notePart = stripMdExtension(normalizeUnicode(notePart));

  return { notePart, heading };
}
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractUnlinkedSearchLines(rawContent: string): string[] {
  const withoutComments = stripObsidianComments(rawContent);
  const lines = withoutComments.split(/\r?\n/);
  const cleaned: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (
        fenceMatch &&
        fenceMatch[1][0] === activeFenceChar &&
        fenceMatch[1].length >= activeFenceLen
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      continue;
    }

    const sanitized = removeLinksAndUrls(maskInlineCode(line)).trim();

    if (sanitized.length > 0) {
      cleaned.push(sanitized);
    }
  }

  return cleaned;
}
