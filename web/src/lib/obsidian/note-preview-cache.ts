import type { NoteApiResponse } from "./types";
import { apiNoteHref } from "./url";

const MAX_CACHE_SIZE = 50;
const PREVIEW_TTL_MS = 5 * 60 * 1000;
const previewCache = new Map<string, { data: NoteApiResponse; fetchedAt: number }>();

/**
 * Fetches parsed note data from `/api/v/[vault]/notes/[...slug]` with an in-memory LRU cache (max 50).
 */
export async function fetchNotePreview(
  vault: string,
  slug: string,
  signal?: AbortSignal
): Promise<NoteApiResponse> {
  const normalizedSlug = slug.normalize("NFC");
  const key = `${vault}\0${normalizedSlug}`;
  const cached = previewCache.get(key);
  if (cached && Date.now() - cached.fetchedAt <= PREVIEW_TTL_MS) {
    // Refresh recency for LRU
    previewCache.delete(key);
    previewCache.set(key, cached);
    return cached.data;
  }
  if (cached) previewCache.delete(key);

  const response = await fetch(apiNoteHref(vault, normalizedSlug), { signal });
  if (!response.ok) {
    throw new Error(`Failed to fetch note preview (${response.status})`);
  }

  const data = (await response.json()) as NoteApiResponse;
  if (previewCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) {
      previewCache.delete(oldestKey);
    }
  }
  previewCache.set(key, { data, fetchedAt: Date.now() });
  return data;
}

/**
 * Clears the client-side note preview cache (primarily for testing).
 */
export function clearNotePreviewCache(): void {
  previewCache.clear();
}
