import type { NoteApiResponse } from "./types";

const MAX_CACHE_SIZE = 50;
const previewCache = new Map<string, NoteApiResponse>();

function encodeApiNotePath(slug: string): string {
  const encoded = slug
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/notes/${encoded}`;
}

/**
 * Fetches parsed note data from `/api/notes/[...slug]` with an in-memory LRU cache (max 50).
 */
export async function fetchNotePreview(
  slug: string,
  signal?: AbortSignal
): Promise<NoteApiResponse> {
  const normalizedSlug = slug.normalize("NFC");
  const cached = previewCache.get(normalizedSlug);
  if (cached) {
    // Refresh recency for LRU
    previewCache.delete(normalizedSlug);
    previewCache.set(normalizedSlug, cached);
    return cached;
  }

  const response = await fetch(encodeApiNotePath(normalizedSlug), { signal });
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
  previewCache.set(normalizedSlug, data);
  return data;
}

/**
 * Clears the client-side note preview cache (primarily for testing).
 */
export function clearNotePreviewCache(): void {
  previewCache.clear();
}
