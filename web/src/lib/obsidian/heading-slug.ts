// Client-safe: no node-only imports. Shared by the server parser and browser code
// (agent quote highlighting), so it must not live in `parser.ts`.

/** Heading anchor id, as the Markdown renderer assigns it. */
export function slugifyHeading(text: string): string {
  const normalized = text
    .normalize("NFC")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/[\s-]+/g, "-");
  return normalized;
}
