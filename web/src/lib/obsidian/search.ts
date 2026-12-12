import type {
  ObsidianNote,
  SearchApiResponse,
  SearchMatch,
  SearchResultItem,
  VaultIndex,
} from "./types";
import { stripHtmlComments } from "./note-markdown";
import { stripObsidianComments } from "./vault";

export interface ParsedSearchQuery {
  tagFilters: string[];
  pathFilters: string[];
  terms: string[];
}

const MAX_MATCHES_PER_NOTE = 5;
export const MAX_QUERY_LENGTH = 256;
const MAX_TERMS = 16;
const MAX_COUNT_PER_TERM = 1000;

// Comment-stripped note text, computed once per note object (the vault index
// is rebuilt on change, so stale entries are garbage-collected with it).
const strippedBodyCache = new WeakMap<ObsidianNote, string>();

function getStrippedBody(note: ObsidianNote): string {
  let cleaned = strippedBodyCache.get(note);
  if (cleaned === undefined) {
    cleaned = stripHtmlComments(stripObsidianComments(note.rawContent));
    strippedBodyCache.set(note, cleaned);
  }
  return cleaned;
}
const CONTEXT_BEFORE = 40;
const CONTEXT_AFTER = 80;

/**
 * Parses Obsidian-style search queries supporting `tag:#foo`, `path:folder`,
 * quoted phrases `"exact phrase"`, and free-text AND terms.
 */
export function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const tagFilters: string[] = [];
  const pathFilters: string[] = [];
  const terms: string[] = [];
  const seenTerms = new Set<string>();
  const addTerm = (term: string) => {
    const key = term.toLowerCase();
    if (seenTerms.has(key) || seenTerms.size >= MAX_TERMS) return;
    seenTerms.add(key);
    terms.push(term);
  };

  const tokenRe = /"([^"]+)"|(\S+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(rawQuery)) !== null) {
    if (match[1] !== undefined) {
      const phrase = match[1].trim();
      if (phrase) addTerm(phrase);
      continue;
    }

    const token = match[2];
    const lower = token.toLowerCase();

    if (lower.startsWith("tag:")) {
      const tag = token.slice(4).trim().replace(/^#/, "").toLowerCase();
      if (tag) tagFilters.push(tag);
    } else if (lower.startsWith("path:")) {
      const pathVal = token.slice(5).trim().toLowerCase();
      if (pathVal) pathFilters.push(pathVal);
    } else if (token.trim()) {
      addTerm(token.trim());
    }
  }

  return { tagFilters, pathFilters, terms };
}

function noteMatchesTagFilters(note: ObsidianNote, tagFilters: string[]): boolean {
  if (tagFilters.length === 0) return true;
  const noteTagsLower = note.tags.map((t) => t.toLowerCase());
  return tagFilters.every((filter) =>
    noteTagsLower.some((t) => t === filter || t.startsWith(`${filter}/`))
  );
}

function noteMatchesPathFilters(note: ObsidianNote, pathFilters: string[]): boolean {
  if (pathFilters.length === 0) return true;
  const hay = `${note.filePath} ${note.slug}`.toLowerCase();
  return pathFilters.every((filter) => hay.includes(filter));
}

function collectTermMatches(
  cleanText: string,
  terms: string[]
): { allTermsFound: boolean; matches: SearchMatch[]; totalOccurrences: number } {
  if (terms.length === 0) {
    return { allTermsFound: true, matches: [], totalOccurrences: 0 };
  }

  const lowerText = cleanText.toLowerCase();
  const positions: Array<{ index: number; length: number }> = [];
  let totalOccurrences = 0;

  for (const term of terms) {
    const lowerTerm = term.toLowerCase();
    let countForTerm = 0;
    let cursor = 0;

    while (cursor < lowerText.length) {
      const idx = lowerText.indexOf(lowerTerm, cursor);
      if (idx === -1) break;
      countForTerm++;
      totalOccurrences++;
      // Only the earliest few positions per term can ever be displayed.
      if (countForTerm <= MAX_MATCHES_PER_NOTE) {
        positions.push({ index: idx, length: lowerTerm.length });
      }
      if (countForTerm >= MAX_COUNT_PER_TERM) break;
      cursor = idx + Math.max(1, lowerTerm.length);
    }

    if (countForTerm === 0) {
      return { allTermsFound: false, matches: [], totalOccurrences: 0 };
    }
  }

  positions.sort((a, b) => a.index - b.index);

  const matches: SearchMatch[] = [];
  for (const pos of positions.slice(0, MAX_MATCHES_PER_NOTE)) {
    const sliceStart = Math.max(0, pos.index - CONTEXT_BEFORE);
    const sliceEnd = Math.min(cleanText.length, pos.index + pos.length + CONTEXT_AFTER);
    const prefix = sliceStart > 0 ? "…" : "";
    const suffix = sliceEnd < cleanText.length ? "…" : "";
    const rawSlice = cleanText.slice(sliceStart, sliceEnd).replace(/\r?\n/g, " ");
    const matchStart = prefix.length + (pos.index - sliceStart);
    const matchEnd = matchStart + pos.length;

    matches.push({
      excerpt: `${prefix}${rawSlice}${suffix}`,
      matchStart,
      matchEnd,
    });
  }

  return { allTermsFound: true, matches, totalOccurrences };
}

/**
 * Full-text searches the indexed vault notes (excluding `draft: true` and `%%comments%%`).
 */
export function searchVault(
  index: VaultIndex,
  rawQuery: string,
  limit = 50
): SearchApiResponse {
  rawQuery = rawQuery.slice(0, MAX_QUERY_LENGTH);
  const { tagFilters, pathFilters, terms } = parseSearchQuery(rawQuery);

  if (tagFilters.length === 0 && pathFilters.length === 0 && terms.length === 0) {
    return {
      query: rawQuery,
      totalNotes: 0,
      totalMatches: 0,
      results: [],
    };
  }

  interface RankedResult {
    item: SearchResultItem;
    titleHit: boolean;
  }

  const ranked: RankedResult[] = [];
  let totalMatches = 0;

  for (const note of Object.values(index.notesBySlug)) {
    if (!noteMatchesTagFilters(note, tagFilters)) continue;
    if (!noteMatchesPathFilters(note, pathFilters)) continue;

    const cleanBody = getStrippedBody(note);
    const titleAndAliases = `${note.title} ${note.aliases.join(" ")}`.toLowerCase();
    const titleHit =
      terms.length > 0 &&
      terms.every((term) => titleAndAliases.includes(term.toLowerCase()));

    const searchableText = [note.title, ...note.aliases, cleanBody]
      .filter(Boolean)
      .join("\n");
    const { allTermsFound, matches, totalOccurrences } = collectTermMatches(
      searchableText,
      terms
    );

    if (!allTermsFound) continue;

    const matchCount = terms.length === 0 ? 1 : totalOccurrences;
    totalMatches += matchCount;

    ranked.push({
      titleHit,
      item: {
        slug: note.slug,
        title: note.title,
        filePath: note.filePath,
        tags: note.tags,
        matchCount,
        matches:
          terms.length === 0 && note.excerpt
            ? [{ excerpt: note.excerpt, matchStart: 0, matchEnd: 0 }]
            : matches,
      },
    });
  }

  ranked.sort((a, b) => {
    if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
    if (a.item.matchCount !== b.item.matchCount) {
      return b.item.matchCount - a.item.matchCount;
    }
    return a.item.title.localeCompare(b.item.title);
  });

  return {
    query: rawQuery,
    totalNotes: ranked.length,
    totalMatches,
    results: ranked.slice(0, limit).map((r) => r.item),
  };
}
