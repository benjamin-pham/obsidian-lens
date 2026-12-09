import { getUnlinkedMentionsForSlug } from "@/lib/obsidian/vault";
import type { VaultIndex } from "@/lib/obsidian/types";

export function snapshotForGolden(index: VaultIndex): unknown {
  const { unlinkedMentionsBySlug: _omit, ...rest } = index as VaultIndex & {
    unlinkedMentionsBySlug?: unknown;
  };
  void _omit;
  const mentions: Record<string, unknown> = {};
  for (const slug of Object.keys(index.notesBySlug).sort()) {
    mentions[slug] = getUnlinkedMentionsForSlug(index, slug);
  }
  return JSON.parse(JSON.stringify({ ...rest, mentions }));
}
