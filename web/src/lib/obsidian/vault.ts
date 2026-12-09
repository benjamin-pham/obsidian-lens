import path from "node:path";
import type {
  BacklinkItem,
  ObsidianCanvas,
  ObsidianNote,
  OutgoingLinkItem,
  UnlinkedMentionItem,
  VaultIndex,
} from "./types";

import { getLinkResolver } from "./link-resolver";
import { computeUnlinkedMentions } from "./unlinked-mentions";
import { assembleVaultIndex } from "./vault-assemble";
import { readAllEntries } from "./vault-scan";
import { normalizeUnicode, safeDecodeURIComponent } from "./vault-text";

// The vault is user content read at runtime, not part of the app bundle:
// keep Turbopack from tracing it (or the whole project) into the build output.
export const DEFAULT_VAULT_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.cwd(),
  "../knowledge"
);

export {
  stripObsidianComments,
  extractInlineTags,
  countNoteStats,
} from "./vault-text";

export function resolveWikiLink(
  target: string,
  index: VaultIndex
): { note: ObsidianNote | null; heading?: string } {
  return getLinkResolver(index).resolve(target);
}

export async function buildVaultIndex(
  vaultDir: string = DEFAULT_VAULT_DIR
): Promise<VaultIndex> {
  return assembleVaultIndex(await readAllEntries(path.resolve(/*turbopackIgnore: true*/ vaultDir)));
}

/**
 * Safely looks up a note by slug without hitting Object.prototype properties
 * (e.g. `toString`, `constructor`).
 */
export function getNoteBySlug(
  index: VaultIndex,
  slug: string
): ObsidianNote | null {
  return Object.hasOwn(index.notesBySlug, slug)
    ? index.notesBySlug[slug]
    : null;
}

/**
 * Safely looks up a canvas by slug without hitting Object.prototype properties.
 */
export function getCanvasBySlug(
  index: VaultIndex,
  slug: string
): ObsidianCanvas | null {
  return Object.hasOwn(index.canvasesBySlug, slug)
    ? index.canvasesBySlug[slug]
    : null;
}

/**
 * Resolves a wikilink target ending with `.canvas` against `canvasesBySlug`.
 */
export function resolveCanvasLink(
  rawTarget: string,
  index: VaultIndex
): ObsidianCanvas | null {
  const withoutAlias = rawTarget.split("|")[0].split("#")[0].trim();
  const cleaned = normalizeUnicode(
    safeDecodeURIComponent(withoutAlias).replace(/\\/g, "/").replace(/^\.?\//, "")
  );
  if (!cleaned.toLowerCase().endsWith(".canvas")) {
    return null;
  }
  if (Object.hasOwn(index.canvasesBySlug, cleaned)) {
    return index.canvasesBySlug[cleaned];
  }
  const cleanedLower = cleaned.toLowerCase();
  const matches = Object.values(index.canvasesBySlug).filter(
    (c) =>
      c.slug.toLowerCase() === cleanedLower ||
      path.posix.basename(c.slug).toLowerCase() === cleanedLower
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.slug.localeCompare(b.slug));
  return matches[0];
}

/**
 * Safely looks up backlinks for a note slug without hitting Object.prototype
 * properties.
 */
export function getBacklinksForSlug(
  index: VaultIndex,
  slug: string
): BacklinkItem[] {
  return Object.hasOwn(index.backlinksBySlug, slug)
    ? index.backlinksBySlug[slug]
    : [];
}

/**
 * Safely looks up outgoing links for a note slug without hitting Object.prototype
 * properties.
 */
export function getOutgoingLinksForSlug(
  index: VaultIndex,
  slug: string
): OutgoingLinkItem[] {
  return Object.hasOwn(index.outgoingLinksBySlug, slug)
    ? index.outgoingLinksBySlug[slug]
    : [];
}

/**
 * Safely looks up unlinked mentions for a note slug without hitting
 * Object.prototype properties.
 */
export function getUnlinkedMentionsForSlug(
  index: VaultIndex,
  slug: string
): UnlinkedMentionItem[] {
  return computeUnlinkedMentions(index, slug);
}
