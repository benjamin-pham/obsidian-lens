import { describe, expect, it } from "vitest";
import {
  countAsciiWords,
  countNoteStats,
  extractInlineTags,
  extractUnlinkedSearchLines,
  maskInlineCode,
  stripObsidianComments,
} from "@/lib/obsidian/vault-text";
import { tokenizeForMentions } from "@/lib/obsidian/vault-entry";

// Verbatim copies of the pre-optimization implementations (the oracle).
function legacyMaskInlineCode(line: string): string {
  let result = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "`") {
      let tickCount = 0;
      while (i + tickCount < line.length && line[i + tickCount] === "`") tickCount++;
      const closingDelimiter = "`".repeat(tickCount);
      const closeIndex = line.indexOf(closingDelimiter, i + tickCount);
      if (closeIndex !== -1) {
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
      result += line[i];
      i++;
    }
  }
  return result;
}

// Oracle copy of the F10 lookahead.
/**
 * Line index of the real closer of the multiline `%%` comment opened before
 * `lines[from]`, or -1 if it never closes.
 * A `%%` inside a later fenced block that is itself properly terminated is code
 * (not a closer); a fence left open to end of input is treated as comment text.
 */
function legacyClosesLater(lines: string[], from: number): number {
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

function legacyStripObsidianComments(rawContent: string): string {
  const lines = rawContent.split(/\r?\n/);
  const output: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  let inMultilineComment = false;
  let commentCloseLine = -1; // F10: fences inside a closed comment are ignored
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (inMultilineComment && commentCloseLine >= 0 && lineIdx < commentCloseLine) continue;
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (fenceMatch && fenceMatch[1][0] === activeFenceChar && fenceMatch[1].length >= activeFenceLen) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      output.push(line);
      continue;
    }
    const openFence = trimmedStart.match(/^(`{3,}|~{3,})(.*)$/);
    if (!(inMultilineComment && commentCloseLine >= 0) && openFence && !(openFence[1][0] === "`" && openFence[2].includes("`"))) {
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
        while (cursor + tickCount < line.length && line[cursor + tickCount] === "`") tickCount++;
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
        commentCloseLine = legacyClosesLater(lines, lineIdx + 1);
        cursor = line.length;
        break;
      }
      lineResult += line[cursor];
      cursor++;
    }
    if (!inMultilineComment || lineResult.length > 0) output.push(lineResult);
  }
  return output.join("\n");
}

function legacyExtractUnlinkedSearchLines(rawContent: string): string[] {
  const lines = legacyStripObsidianComments(rawContent).split(/\r?\n/);
  const cleaned: string[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (fenceMatch && fenceMatch[1][0] === activeFenceChar && fenceMatch[1].length >= activeFenceLen) {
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
    const sanitized = legacyMaskInlineCode(line)
      .replace(/!\[\[[^\]]+\]\]/g, " ")
      .replace(/\[\[[^\]]+\]\]/g, " ")
      .replace(/https?:\/\/[^\s)]+/gi, " ")
      .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
      .trim();
    if (sanitized.length > 0) cleaned.push(sanitized);
  }
  return cleaned;
}

function legacyExtractInlineTags(rawContent: string): string[] {
  const lines = legacyStripObsidianComments(rawContent).split(/\r?\n/);
  const tags: string[] = [];
  const seen = new Set<string>();
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;
  for (const line of lines) {
    const trimmedStart = line.replace(/^ {0,3}/, "");
    if (activeFenceChar !== null) {
      const fenceMatch = trimmedStart.match(/^(`{3,}|~{3,})\s*$/);
      if (fenceMatch && fenceMatch[1][0] === activeFenceChar && fenceMatch[1].length >= activeFenceLen) {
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
    const masked = legacyMaskInlineCode(line)
      .replace(/!\[\[[^\]]+\]\]/g, " ")
      .replace(/\[\[[^\]]+\]\]/g, " ")
      .replace(/https?:\/\/[^\s)]+/gi, " ")
      .replace(/\[[^\]]*\]\([^)]*\)/g, " ");
    const tagPattern = /(^|[\s([{\-*_=~])#([\p{L}\p{N}_/-]+)/gu;
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(masked)) !== null) {
      const rawTag = match[2].replace(/\/+$/, "").normalize("NFC");
      if (!rawTag || /^\d+$/.test(rawTag)) continue;
      if (!/[\p{L}_]/u.test(rawTag)) continue;
      if (!seen.has(rawTag)) {
        seen.add(rawTag);
        tags.push(rawTag);
      }
    }
  }
  return tags;
}

function legacyTokenize(text: string): Set<string> {
  const fold = (token: string) => {
    if (/^[\x00-\x7f]*$/.test(token)) return token.toLowerCase();
    let out = "";
    for (const c of token) out += c.toLowerCase().toUpperCase().toLowerCase();
    return out;
  };
  const set = new Set<string>();
  for (const m of text.matchAll(/[\p{L}\p{N}_]+/gu)) set.add(fold(m[0]));
  return set;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "a", "B", "z9", "_", " ", "  ", "\n", "\r\n", "\r", "`", "``", "```", "~~~", "%", "%%",
  "#", "#tag", "'", "-", "’", "[[x]]", "![[y]]", "é", "S", "ß", "😀", "\t", "   ```js", ".",
  "[", "]", "(", ")", "#a/b/", "#123", "(#x)", "#é", "x#y", "[t](u)", "http://a.b", "HTTPS://x", "://", ":", "/", "!",
];

function randomText(rnd: () => number, ascii: boolean): string {
  const pool = ascii ? PIECES.filter((p) => /^[\x00-\x7f]*$/.test(p)) : PIECES;
  let s = "";
  const n = Math.floor(rnd() * 40);
  for (let i = 0; i < n; i++) s += pool[Math.floor(rnd() * pool.length)];
  return s;
}

describe("vault-text fast paths match the legacy implementations", () => {
  it("stripObsidianComments, maskInlineCode, tokenizeForMentions, word counts", () => {
    const rnd = mulberry32(42);
    for (let i = 0; i < 6000; i++) {
      const text = randomText(rnd, i % 2 === 0);
      expect(stripObsidianComments(text), JSON.stringify(text)).toBe(
        legacyStripObsidianComments(text)
      );
      expect(maskInlineCode(text), JSON.stringify(text)).toBe(legacyMaskInlineCode(text));
      expect(extractInlineTags(text), JSON.stringify(text)).toEqual(legacyExtractInlineTags(text));
      expect(extractUnlinkedSearchLines(text), JSON.stringify(text)).toEqual(
        legacyExtractUnlinkedSearchLines(text)
      );
      expect(tokenizeForMentions(text), JSON.stringify(text)).toEqual(legacyTokenize(text));
      const words = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
      if (/^[\x00-\x7f]*$/.test(text)) {
        expect(countAsciiWords(text), JSON.stringify(text)).toBe(words);
      }
    }
  }, 30_000);

  it("ignores fences inside a closed multiline comment (F10)", () => {
    const out = stripObsidianComments("a\n%%\n```\nsecret\n%%\nb");
    expect(out).not.toContain("secret");
    expect(out).not.toContain("```");
    expect(out).toContain("a");
    expect(out).toContain("b");
  });

  it("keeps the current behavior for an unclosed comment followed by a fence", () => {
    expect(stripObsidianComments("a\n%%\n```\ncode\n```\nb")).toBe("a\n```\ncode\n```\nb");
  });

  it("treats %% inside a later terminated fence as code, not a closer", () => {
    const t = "%% open\n```\nx %% y\n```\nz";
    expect(stripObsidianComments(t)).toBe("```\nx %% y\n```\nz");
  });

  it("ends a closed comment at the real closer, not at a %% inside a fence", () => {
    const out = stripObsidianComments("%% open\n```\nx %% y\n```\nz %%\nend");
    expect(out).toBe("\nend");
    for (const w of ["open", "x", "y", "z"]) expect(out).not.toMatch(new RegExp(`\\b${w}\\b`));
  });

  it("keeps word counts and inline tags on representative notes", () => {
    expect(countNoteStats("Don't stop-me now -- x'y' a-'b")).toEqual({
      wordCount: 6,
      charCount: 30,
    });
    expect(countNoteStats("Héllo l’été  %%hidden%% done")).toEqual({
      wordCount: 3,
      charCount: 18,
    });
    expect(extractInlineTags("no tags here\n#one and `#code` %%#hidden%%\n```\n#fenced\n```\n#two")).toEqual([
      "one",
      "two",
    ]);
  });
});
