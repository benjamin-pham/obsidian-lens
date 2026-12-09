import { getUnlinkedMentionsForSlug } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";

export function snapshotForGolden(index: VaultIndex): unknown {
  // publishedAssets is a Set (serializes as {}); it is covered by its own tests.
  const { unlinkedMentionsBySlug: _omit, publishedAssets: _published, ...rest } = index as VaultIndex & {
    unlinkedMentionsBySlug?: unknown;
  };
  void _omit;
  void _published;
  const mentions: Record<string, unknown> = {};
  for (const slug of Object.keys(index.notesBySlug).sort()) {
    mentions[slug] = getUnlinkedMentionsForSlug(index, slug);
  }
  return JSON.parse(JSON.stringify({ ...rest, mentions }));
}
