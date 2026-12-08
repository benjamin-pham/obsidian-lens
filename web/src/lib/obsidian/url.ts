/**
 * Encodes each path segment of a note slug and returns its `/notes/...` route path.
 */
export function encodeNoteHref(slug: string): string {
  const encoded = slug
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/notes/${encoded}`;
}
