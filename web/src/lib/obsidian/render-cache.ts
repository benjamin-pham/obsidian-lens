import { parseCanvasFile } from "./canvas";
import { parseNoteMarkdown } from "./parser";
import type {
  ObsidianCanvas,
  ObsidianNote,
  ParsedCanvas,
  ParsedNote,
  VaultIndex,
} from "./types";

type Rendered = ParsedNote | ParsedCanvas;

const MAX_ENTRIES = 200;
/** Total weight (string chars, roughly retained size) of settled entries per index. */
export const MAX_CACHE_CHARS = 64 * 1024 * 1024;
/** A single render heavier than this is returned but never cached. */
export const MAX_CACHED_ENTRY_CHARS = 8 * 1024 * 1024;

interface CacheEntry {
  promise: Promise<Rendered>;
  /** 0 while pending; set once the render settles. */
  weight: number;
}

interface IndexCache {
  entries: Map<string, CacheEntry>;
  totalWeight: number;
}

// Every published snapshot is a new VaultIndex object, so identity stands in
// for the index version: a new snapshot starts with an empty cache.
const caches = new WeakMap<VaultIndex, IndexCache>();

function weightOf(result: Rendered): number {
  if ("html" in result) {
    let w = result.html.length;
    for (const h of result.headings) w += h.text.length;
    return w;
  }
  let w = 0;
  for (const node of result.nodes) {
    w += (node.html?.length ?? 0) + (node.label?.length ?? 0);
  }
  for (const edge of result.edges) w += edge.label?.length ?? 0;
  return w;
}

function remove(cache: IndexCache, key: string): void {
  const entry = cache.entries.get(key);
  if (!entry) return;
  cache.entries.delete(key);
  cache.totalWeight -= entry.weight;
}

/** Drops least recently used entries (never `keep`) until both caps hold. */
function evict(cache: IndexCache, keep?: string): void {
  for (const key of cache.entries.keys()) {
    if (cache.entries.size <= MAX_ENTRIES && cache.totalWeight <= MAX_CACHE_CHARS) return;
    if (key !== keep) remove(cache, key);
  }
}

function cached<T extends Rendered>(
  index: VaultIndex,
  key: string,
  render: () => Promise<T>
): Promise<T> {
  let cache = caches.get(index);
  if (!cache) {
    cache = { entries: new Map(), totalWeight: 0 };
    caches.set(index, cache);
  }
  const hit = cache.entries.get(key);
  if (hit) {
    // Refresh recency.
    cache.entries.delete(key);
    cache.entries.set(key, hit);
    return hit.promise as Promise<T>;
  }
  const pending = render();
  const entry: CacheEntry = { promise: pending, weight: 0 };
  cache.entries.set(key, entry);
  evict(cache, key);
  const owner = cache;
  pending.then(
    (result) => {
      if (owner.entries.get(key) !== entry) return; // already evicted
      const weight = weightOf(result);
      if (weight > MAX_CACHED_ENTRY_CHARS) {
        remove(owner, key);
        return;
      }
      entry.weight = weight;
      owner.totalWeight += weight;
      evict(owner, key);
    },
    () => {
      if (owner.entries.get(key) === entry) remove(owner, key);
    }
  );
  return pending;
}

// Rendering is called without an embed context so each cached render gets a
// fresh per-render budget.
export function renderNote(index: VaultIndex, note: ObsidianNote): Promise<ParsedNote> {
  return cached(index, `note:${note.slug}`, () =>
    parseNoteMarkdown(note.rawContent, note.slug, index)
  );
}

export function renderCanvas(index: VaultIndex, canvas: ObsidianCanvas): Promise<ParsedCanvas> {
  return cached(index, `canvas:${canvas.slug}`, () => parseCanvasFile(canvas, index));
}
