import type { ObsidianNote, UnlinkedMentionItem, VaultIndex } from "./types";
import {
  getParsedMentionInfo,
  hasCombiningYpogegrammeni,
  tokenizeForMentions,
  type NoteMentionInfo,
} from "./vault-entry";
import { processGlobal } from "./process-global";
import {
  escapeRegExp,
  extractUnlinkedSearchLines,
  stripMarkdownForExcerpt,
} from "./vault-text";

/**
 * On-demand unlinked mentions, exactly equivalent to the former O(N^2) build
 * block. A token pre-filter narrows the source notes; every surviving
 * candidate is verified with the legacy regex.
 *
 * Soundness of the pre-filter (a regex match must imply the source contains
 * all of the term's tokens):
 * - The regex runs with `iu`, i.e. simple case folding, which is NOT the same
 *   as `toLowerCase()` (e.g. "ſ"~"s", final sigma, "ẞ"~"ß"). Tokens are
 *   therefore compared through the folded `tokenizeForMentions`, per-code-point
 *   lower(upper(lower(c))), which is constant on every regex case-equivalence
 *   class (verified exhaustively in the test suite).
 * - The matched region equals the term char by char (modulo folding), and is
 *   delimited by non-word characters, so each word run of the term is a
 *   complete word run of the source.
 * - Only U+0345 changes word-ness under folding (Mn vs the letter iota).
 *   Notes containing it are always candidates, and terms containing it scan
 *   every note.
 * - A term with zero tokens (emoji / punctuation only) scans every note.
 *
 * Cost model: a note's tokens come from parse time (`parseVaultEntry`), so a
 * query only walks token sets. Searchable lines are not stored; they are
 * re-extracted from `rawContent` for candidates only, and dropped afterwards.
 */

/**
 * Fallback for notes that did not come from parseVaultEntry (hand-built
 * indexes): tokens computed lazily once per note object.
 */
const fallbackInfo = processGlobal(
  "mentionFallbackInfo",
  () => new WeakMap<ObsidianNote, NoteMentionInfo>()
);
/** Per snapshot: result arrays, so repeat calls return the same instance. */
const resultCaches = processGlobal(
  "mentionResults",
  () => new WeakMap<VaultIndex, Map<string, UnlinkedMentionItem[]>>()
);

/**
 * Mention info of a note. `lines` is set only when the fallback had to
 * extract them right now (so the caller can verify without extracting twice).
 */
function getMentionInfo(note: ObsidianNote): { info: NoteMentionInfo; lines?: string[] } {
  const parsed = getParsedMentionInfo(note) ?? fallbackInfo.get(note);
  if (parsed) return { info: parsed };
  const lines = extractUnlinkedSearchLines(note.rawContent);
  const text = lines.join("\n");
  const info: NoteMentionInfo = {
    tokens: tokenizeForMentions(text),
    hasU0345: hasCombiningYpogegrammeni(text),
  };
  fallbackInfo.set(note, info);
  return { info, lines };
}

function compute(
  index: VaultIndex,
  targetSlug: string
): UnlinkedMentionItem[] {
  const target = index.notesBySlug[targetSlug];

  const candidateTerms = Array.from(
    new Set(
      [target.title, ...target.aliases].map((t) => t.trim()).filter((t) => t.length >= 3)
    )
  ).sort((a, b) => b.length - a.length);
  if (candidateTerms.length === 0) return [];

  const termPatterns = candidateTerms.map((term) => ({
    term,
    regex: new RegExp(
      `(^|[^\\p{L}\\p{N}_])(${escapeRegExp(term)})(?=$|[^\\p{L}\\p{N}_])`,
      "iu"
    ),
  }));

  // null = this term must scan every note (zero tokens, or contains U+0345).
  const termTokenSets = candidateTerms.map((term) =>
    hasCombiningYpogegrammeni(term) ? null : tokenizeForMentions(term)
  );
  const scanAll = termTokenSets.some((t) => t === null || t.size === 0);

  // Filter first, then sort only the candidates: a stable sort of a subset
  // keeps the same relative order as sorting everything and filtering after.
  const candidates: { note: ObsidianNote; lines?: string[] }[] = [];
  for (const sourceNote of Object.values(index.notesBySlug)) {
    if (sourceNote.slug === targetSlug) continue;
    const { info, lines } = getMentionInfo(sourceNote);
    if (
      !scanAll &&
      !info.hasU0345 &&
      !termTokenSets.some((set) => {
        for (const token of set as Set<string>) {
          if (!info.tokens.has(token)) return false;
        }
        return true;
      })
    ) {
      continue;
    }
    candidates.push({ note: sourceNote, lines });
  }
  candidates.sort((a, b) => a.note.slug.localeCompare(b.note.slug));

  const mentions: UnlinkedMentionItem[] = [];
  for (const { note: sourceNote, lines } of candidates) {
    let countForPair = 0;
    for (const line of lines ?? extractUnlinkedSearchLines(sourceNote.rawContent)) {
      if (countForPair >= 3) break;
      for (const { regex } of termPatterns) {
        const match = regex.exec(line);
        if (match) {
          mentions.push({
            sourceSlug: sourceNote.slug,
            sourceTitle: sourceNote.title,
            matchedTerm: match[2],
            excerpt: stripMarkdownForExcerpt(line),
          });
          countForPair++;
          break;
        }
      }
    }
  }
  return mentions;
}

export function computeUnlinkedMentions(
  index: VaultIndex,
  targetSlug: string
): UnlinkedMentionItem[] {
  if (!Object.hasOwn(index.notesBySlug, targetSlug)) return [];
  let results = resultCaches.get(index);
  if (!results) {
    results = new Map();
    resultCaches.set(index, results);
  }
  let cached = results.get(targetSlug);
  if (!cached) {
    cached = compute(index, targetSlug);
    results.set(targetSlug, cached);
  }
  return cached;
}
