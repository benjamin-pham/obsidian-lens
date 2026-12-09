import matter from "gray-matter";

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
 * Line index of the real closer of the multiline `%%` comment opened before
 * `lines[from]`, or -1 if it never closes.
 * A `%%` inside a later fenced block that is itself properly terminated is code
 * (not a closer); a fence left open to end of input is treated as comment text.
 */
function commentClosesLater(lines: string[], from: number): number {
  let fenceChar: string | null = null;
  let fenceLen = 0;
  let pending = -1;
  for (let j = from; j < lines.length; j++) {
    const line = lines[j];
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (fenceChar !== null) {
      const m = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (m && m[1][0] === fenceChar && m[1].length >= fenceLen) {
        fenceChar = null;
        pending = -1;
        continue;
      }
      if (pending < 0 && line.includes("%%")) pending = j;
      continue;
    }
    if (line.includes("%%")) return j;
    const open = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (open && !(open[1][0] === "`" && open[2].includes("`"))) {
      fenceChar = open[1][0];
      fenceLen = open[1].length;
      pending = -1;
    }
  }
  return pending;
}

/**
 * Strips Obsidian `%%...%%` comments (inline and multiline) while preserving
 * fenced code blocks and inline code spans. A `%%` that never closes stops at
 * the next fenced code block or end of input so code fences are never
 * swallowed; fences inside a comment that does close are part of the comment.
 */
export function stripObsidianComments(rawContent: string): string {
  // No "%%" anywhere: every line is kept verbatim, only CRLF becomes LF
  // (exactly what the split/join below produces).
  if (!rawContent.includes("%%")) {
    return rawContent.includes("\r") ? rawContent.replace(/\r\n/g, "\n") : rawContent;
  }
  const lines = rawContent.split(/\r?\n/);
  const output: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let inMultilineComment = false;
  // Line of the closer when the open multiline comment is known to close.
  let commentCloseLine = -1;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (inMultilineComment && commentCloseLine >= 0 && lineIdx < commentCloseLine) continue;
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
      output.push(line);
      continue;
    }

    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (
      !(inMultilineComment && commentCloseLine >= 0) &&
      openFence &&
      !(openFence[1][0] === "`" && openFence[2].includes("`"))
    ) {
      // Unclosed %% does not swallow a fenced code block (a comment that does
      // close later ignores fences inside it)
      inMultilineComment = false;
      activeFenceChar = openFence[1][0] as "`" | "~";
      activeFenceLen = openFence[1].length;
      output.push(line);
      continue;
    }

    let cursor = 0;
    let lineResult = "";

    while (cursor < line.length) {
      if (inMultilineComment) {
        const closeIdx = line.indexOf("%%", cursor);
        if (closeIdx === -1) {
          cursor = line.length;
          break;
        }
        inMultilineComment = false;
        cursor = closeIdx + 2;
        continue;
      }

      if (line[cursor] === "`") {
        let tickCount = 0;
        while (cursor + tickCount < line.length && line[cursor + tickCount] === "`") {
          tickCount++;
        }
        const closing = "`".repeat(tickCount);
        const closeIdx = line.indexOf(closing, cursor + tickCount);
        if (closeIdx !== -1) {
          const afterClose = closeIdx + tickCount;
          if (afterClose >= line.length || line[afterClose] !== "`") {
            lineResult += line.slice(cursor, afterClose);
            cursor = afterClose;
            continue;
          }
        }
        lineResult += closing;
        cursor += tickCount;
        continue;
      }

      if (line[cursor] === "%" && line[cursor + 1] === "%") {
        const closeIdx = line.indexOf("%%", cursor + 2);
        if (closeIdx !== -1) {
          cursor = closeIdx + 2;
          continue;
        }
        inMultilineComment = true;
        commentCloseLine = commentClosesLater(lines, lineIdx + 1);
        cursor = line.length;
        break;
      }

      // Plain text up to the next "`" or "%" is copied in one piece.
      const next = nextSpecialIndex(line, cursor + 1, "`", "%");
      lineResult += line.slice(cursor, next);
      cursor = next;
    }

    if (!inMultilineComment || lineResult.length > 0) {
      output.push(lineResult);
    }
  }

  return output.join("\n");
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

/** Yields each line outside fenced code blocks, with its inline code masked. */
function* proseLines(rawContent: string): Generator<{ line: string; masked: string }> {
  const lines = rawContent.split(/\r?\n/);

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
    if (openFence) {
      const fence = openFence[1];
      const infoString = openFence[2];
      // Backtick info strings cannot contain backticks in CommonMark
      if (!(fence[0] === "`" && infoString.includes("`"))) {
        activeFenceChar = fence[0] as "`" | "~";
        activeFenceLen = fence.length;
        continue;
      }
    }

    yield { line, masked: maskInlineCode(line) };
  }
}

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
        const lineText = line.trim();
        results.push({
          target,
          lineText:
            lineText.length <= MAX_EXCERPT_LENGTH
              ? lineText
              : `${lineText.slice(0, MAX_EXCERPT_LENGTH - 1).trimEnd()}…`,
        });
      }
    }
  }

  return results;
}

// Destination: `<...>` or a bare URL allowing one level of balanced parens
// (CommonMark), then an optional title. Alternatives are disjoint (linear).
const MARKDOWN_LINK_PATTERN =
  /\]\(\s*(?:<([^<>\r\n]*)>|((?:[^\s()<>]|\([^\s()<>]*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
// Link reference definition `[label]: dest` (footnotes `[^x]:` excluded).
const LINK_REFERENCE_DEFINITION = /^ {0,3}\[(?!\^)[^\]]+\]:\s*(?:<([^<>\r\n]*)>|(\S+))/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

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
    if (definition) pushRelativeUrl(refs, definition[1] ?? definition[2] ?? "");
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
