// Inline-style sanitizer shared by note-html.ts (server) and chat-svg.ts (client).
// Kept free of rehype/unified imports so the client bundle does not pull them in.

const UNSAFE_STYLE = /url\(|image-set\(|image\(|element\(|src\(|@import|expression\(|\\/;

/** Comments removed, CSS escapes decoded, lowercased; null when it cannot be interpreted safely. */
function normalizeStyle(style: string): string | null {
  const noComments = style.replace(/\/\*[\s\S]*?\*\//g, "");
  if (noComments.includes("/*")) return null; // unterminated comment
  const decoded = noComments
    .replace(/\\([0-9a-f]{1,6})\s?/gi, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/\\([\s\S])/g, "$1")
    .toLowerCase();
  return decoded.includes("/*") ? null : decoded; // an escape must not rebuild a comment
}

/**
 * Keeps only declarations that cannot load a resource. The whole string is normalized first,
 * then split into declarations, and the NORMALIZED text is what is checked and returned, so
 * the browser parses exactly what was inspected. Returns null when nothing safe remains.
 */
export function sanitizeInlineStyle(style: string): string | null {
  const norm = normalizeStyle(style);
  if (norm === null) return null;
  const kept = norm
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !UNSAFE_STYLE.test(d));
  return kept.length ? kept.join(";") : null;
}
