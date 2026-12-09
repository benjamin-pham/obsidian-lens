import path from "node:path";
import { processGlobal } from "./process-global";
import type { ObsidianNote, VaultIndex } from "./types";
import {
  normalizeLinkTarget,
  normalizeUnicode,
  stripMdExtension,
} from "./vault-text";

export interface LinkResolver {
  resolve(target: string): { note: ObsidianNote | null; heading?: string };
}

/** Values are keys of `notesBySlug`, so tables survive note object changes. */
type KeyMap = Map<string, string>;

/**
 * Lookup tables of one resolution context. They depend only on the
 * `notesBySlug` keys and each note's `slug`, `filePath` and `aliases`
 * (`sameResolutionContext`), so a later index with the same context can reuse
 * them; results map back through the current index's `notesBySlug`.
 */
interface ResolverTables {
  /** The latest record these tables were validated against (rebound on reuse). */
  notesBySlug: Record<string, ObsidianNote>;
  exactStem: KeyMap;
  lowerSlugOrStem: KeyMap;
  exactBase: KeyMap;
  lowerBase: KeyMap;
  exactSuffix: KeyMap;
  lowerSuffix: KeyMap;
  exactAlias: KeyMap;
  lowerAlias: KeyMap;
  /** Assembly memo: raw link target -> resolved key (null: unresolved). */
  memo: Map<string, string | null>;
}

function setIfAbsent(map: KeyMap, key: string, value: string): void {
  if (!map.has(key)) map.set(key, value);
}

function addSuffixes(map: KeyMap, value: string, key: string): void {
  let i = value.indexOf("/");
  while (i >= 0) {
    setIfAbsent(map, value.slice(i + 1), key);
    i = value.indexOf("/", i + 1);
  }
}

function buildTables(notesBySlug: Record<string, ObsidianNote>): ResolverTables {
  const tables: ResolverTables = {
    notesBySlug,
    exactStem: new Map(),
    lowerSlugOrStem: new Map(),
    exactBase: new Map(),
    lowerBase: new Map(),
    exactSuffix: new Map(),
    lowerSuffix: new Map(),
    exactAlias: new Map(),
    lowerAlias: new Map(),
    memo: new Map(),
  };
  const { exactStem, lowerSlugOrStem, exactBase, lowerBase, exactSuffix, lowerSuffix } = tables;
  const { exactAlias, lowerAlias } = tables;

  const sorted = Object.entries(notesBySlug).sort(([, a], [, b]) =>
    a.slug.localeCompare(b.slug)
  );

  for (const [key, note] of sorted) {
    const stem = normalizeUnicode(stripMdExtension(note.filePath));
    const slug = note.slug;
    const stemLower = stem.toLowerCase();
    const slugLower = slug.toLowerCase();
    const stemBase = path.posix.basename(stem);
    const slugBase = path.posix.basename(slug);

    setIfAbsent(exactStem, stem, key);

    setIfAbsent(lowerSlugOrStem, slugLower, key);
    setIfAbsent(lowerSlugOrStem, stemLower, key);

    setIfAbsent(exactBase, stemBase, key);
    setIfAbsent(exactBase, slugBase, key);

    setIfAbsent(lowerBase, stemBase.toLowerCase(), key);
    setIfAbsent(lowerBase, slugBase.toLowerCase(), key);

    addSuffixes(exactSuffix, slug, key);
    addSuffixes(exactSuffix, stem, key);
    addSuffixes(lowerSuffix, slugLower, key);
    addSuffixes(lowerSuffix, stemLower, key);

    for (const alias of note.aliases) {
      const normalized = normalizeUnicode(alias);
      setIfAbsent(exactAlias, normalized, key);
      setIfAbsent(lowerAlias, normalized.toLowerCase(), key);
    }
  }
  return tables;
}

function sameAliases(a: string[], b: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when both records yield identical resolver tables. */
function sameResolutionContext(
  a: Record<string, ObsidianNote>,
  b: Record<string, ObsidianNote>
): boolean {
  if (a === b) return true;
  let count = 0;
  for (const key in b) {
    count++;
    if (!Object.hasOwn(a, key)) return false;
    const x = a[key];
    const y = b[key];
    if (
      x !== y &&
      (x.slug !== y.slug || x.filePath !== y.filePath || !sameAliases(x.aliases, y.aliases))
    ) {
      return false;
    }
  }
  let countA = 0;
  for (const key in a) {
    if (Object.hasOwn(a, key)) countA++;
  }
  return count === countA;
}

/** Resolved key of `notePart` (already normalized), or undefined. */
function lookupKey(
  tables: ResolverTables,
  notesBySlug: Record<string, ObsidianNote>,
  notePart: string
): string | undefined {
  if (Object.hasOwn(notesBySlug, notePart)) return notePart;
  const lower = notePart.toLowerCase();
  return (
    tables.exactStem.get(notePart) ??
    tables.lowerSlugOrStem.get(lower) ??
    tables.exactBase.get(notePart) ??
    tables.lowerBase.get(lower) ??
    tables.exactSuffix.get(notePart) ??
    tables.lowerSuffix.get(lower) ??
    tables.exactAlias.get(notePart) ??
    tables.lowerAlias.get(lower)
  );
}

export interface AssemblyLinkResolver extends LinkResolver {
  /** Identity of the lookup tables: equal tables resolve every target the same. */
  readonly tables: object;
  /** resolve(target).note, memoized per raw target for the tables' lifetime. */
  resolveNote(target: string): ObsidianNote | null;
}

function makeResolver(tables: ResolverTables, index: VaultIndex): AssemblyLinkResolver {
  const { notesBySlug } = index;
  return {
    tables,
    resolve(target) {
      const { notePart, heading } = normalizeLinkTarget(target);
      if (!notePart) {
        return { note: null, heading };
      }
      const key = lookupKey(tables, notesBySlug, notePart);
      return { note: key === undefined ? null : notesBySlug[key], heading };
    },
    resolveNote(target) {
      let key = tables.memo.get(target);
      if (key === undefined) {
        const { notePart } = normalizeLinkTarget(target);
        key = (notePart ? lookupKey(tables, notesBySlug, notePart) : undefined) ?? null;
        tables.memo.set(target, key);
      }
      return key === null ? null : notesBySlug[key];
    },
  };
}

const MEMO_LIMIT_PER_NOTE = 32;
const MEMO_LIMIT_BASE = 4096;

const resolverCache = processGlobal(
  "linkResolvers",
  () => new WeakMap<VaultIndex, AssemblyLinkResolver>()
);
const tablesCache = processGlobal(
  "linkResolverTables",
  () => new WeakMap<VaultIndex, ResolverTables>()
);

export function getLinkResolver(index: VaultIndex): LinkResolver {
  return getAssemblyLinkResolver(index, null);
}

/**
 * The cached resolver of `index`. When it is not built yet and `previous` has
 * tables for the same resolution context, those tables (and their memo) are
 * reused instead of rebuilt.
 */
export function getAssemblyLinkResolver(
  index: VaultIndex,
  previous: VaultIndex | null
): AssemblyLinkResolver {
  let resolver = resolverCache.get(index);
  if (!resolver) {
    const prevTables = previous ? tablesCache.get(previous) : undefined;
    let tables: ResolverTables;
    if (prevTables && sameResolutionContext(prevTables.notesBySlug, index.notesBySlug)) {
      tables = prevTables;
      // Point the shared tables at the newest record (equal on every input the
      // tables read, so later context checks stay valid). Otherwise they would
      // keep the first snapshot's superseded notes (and their text) alive.
      tables.notesBySlug = index.notesBySlug;
      // The memo only grows while tables are reused (stale raw targets of
      // edited notes); dropping it is behaviour-neutral, it just refills.
      if (tables.memo.size > MEMO_LIMIT_PER_NOTE * tables.exactStem.size + MEMO_LIMIT_BASE) {
        tables.memo.clear();
      }
    } else {
      tables = buildTables(index.notesBySlug);
    }
    tablesCache.set(index, tables);
    resolver = makeResolver(tables, index);
    resolverCache.set(index, resolver);
  }
  return resolver;
}

/** Test seam: identity of the lookup tables behind `index`'s resolver, if built. */
export function linkResolverTablesOf(index: VaultIndex): object | undefined {
  return tablesCache.get(index);
}
