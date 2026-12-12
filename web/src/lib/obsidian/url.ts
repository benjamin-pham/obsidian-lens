/**
 * Encodes each path segment (dropping empty ones) and joins them with `/`.
 */
function encodeSegments(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function vaultHref(vault: string): string {
  return `/v/${encodeURIComponent(vault)}`;
}

export function noteHref(vault: string, slug: string, hash?: string): string {
  const base = `${vaultHref(vault)}/notes/${encodeSegments(slug)}`;
  return hash ? `${base}#${hash}` : base;
}

export function assetHref(vault: string, path: string, fragment = ""): string {
  return `/api/v/${encodeURIComponent(vault)}/assets/${encodeSegments(path)}${fragment}`;
}

export function apiNoteHref(vault: string, slug: string): string {
  return `/api/v/${encodeURIComponent(vault)}/notes/${encodeSegments(slug)}`;
}

export function apiNoteMarkdownHref(vault: string, slug: string, section?: string): string {
  const base = `/api/v/${encodeURIComponent(vault)}/markdown/${encodeSegments(slug)}`;
  return section ? `${base}?section=${encodeURIComponent(section)}` : base;
}

export function searchApiHref(vault: string, query: string): string {
  return `/api/v/${encodeURIComponent(vault)}/search?q=${encodeURIComponent(query)}`;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Parses a vault-scoped note href back into slug (+ optional hash).
 * Returns null when the href is not under this vault's notes prefix or the slug is empty.
 */
export function parseNoteHref(
  vault: string,
  href: string,
): { slug: string; hash?: string } | null {
  const prefix = noteHref(vault, "");
  if (!href.startsWith(prefix)) return null;
  const rest = href.slice(prefix.length);
  const hashIndex = rest.indexOf("#");
  const pathPart = hashIndex === -1 ? rest : rest.slice(0, hashIndex);
  const hash = hashIndex === -1 ? undefined : rest.slice(hashIndex + 1);
  const slug = pathPart
    .split("/")
    .filter((segment) => segment.length > 0)
    .map(safeDecode)
    .join("/")
    .normalize("NFC");
  if (!slug) return null;
  return hash ? { slug, hash } : { slug };
}

/**
 * CSS selector matching anchors that point at notes of `vault`. The prefix is
 * quoted manually (CSS.escape is not available everywhere, e.g. jsdom).
 */
export function noteLinkSelector(vault: string): string {
  const prefix = noteHref(vault, "").replace(/[\\"]/g, "\\$&");
  return `a[href^="${prefix}"]`;
}
