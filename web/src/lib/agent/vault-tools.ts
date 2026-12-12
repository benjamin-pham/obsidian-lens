import { LIMITS } from "@/lib/agent/config";
import { splitSections } from "@/lib/agent/sections";
import { getBacklinksForSlug, getNoteBySlug, getOutgoingLinksForSlug } from "@/lib/obsidian/vault";
import { publishedBody } from "@/lib/obsidian/note-markdown";
import { searchVault } from "@/lib/obsidian/search";
import type { ObsidianNote, VaultIndex } from "@/lib/obsidian/types";

export class ToolError extends Error {
  constructor(
    public code: "not_found" | "bad_args" | "budget_exceeded" | "already_read",
    message: string
  ) {
    super(message);
    this.name = "ToolError";
  }
}

/** `seen` holds `${slug}#${key}`. */
export interface ReadLedger {
  reads: number;
  chars: number;
  seen: Set<string>;
}

/** Creates a ledger, optionally sharing a pre-existing read-set (per conversation). */
export function createLedger(seen?: Set<string>): ReadLedger {
  return { reads: 0, chars: 0, seen: seen ?? new Set() };
}

export function resolveNote(index: VaultIndex, ref: string): ObsidianNote {
  const r = typeof ref === "string" ? ref.normalize("NFC").trim() : "";
  if (r) {
    const bySlug = getNoteBySlug(index, r);
    if (bySlug) return bySlug;
    for (const n of Object.values(index.notesBySlug)) {
      const fp = n.filePath.normalize("NFC");
      if (fp === r || fp.replace(/\.md$/i, "") === r) return n;
    }
  }
  throw new ToolError("not_found", `Note not found: ${ref}`);
}

function degreeOf(index: VaultIndex, slug: string): number {
  const out = getOutgoingLinksForSlug(index, slug).filter((l) => l.resolved).length;
  return out + getBacklinksForSlug(index, slug).length;
}

export function vaultMap(index: VaultIndex) {
  const notes = Object.values(index.notesBySlug);
  const folders = new Set<string>();
  const tagCounts = new Map<string, number>();
  for (const n of notes) {
    const dir = n.slug.includes("/") ? n.slug.slice(0, n.slug.lastIndexOf("/")) : "";
    if (dir) folders.add(dir);
    for (const t of new Set(n.tags)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  }
  const hubs = notes
    .map((n) => ({ slug: n.slug, title: n.title, degree: degreeOf(index, n.slug) }))
    .sort((a, b) => b.degree - a.degree || a.slug.localeCompare(b.slug))
    .slice(0, LIMITS.hubCount);
  const tags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  return { totalNotes: notes.length, folders: [...folders].sort(), hubs, tags };
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function searchTool(index: VaultIndex, query: string, limit?: number) {
  if (typeof query !== "string" || !query.trim()) {
    throw new ToolError("bad_args", "query must be a non-empty string");
  }
  const n = Math.min(Math.max(1, Math.floor(limit ?? LIMITS.searchLimit) || LIMITS.searchLimit), LIMITS.searchLimit);
  return searchVault(index, query, n).results.slice(0, n).map((r) => ({
    slug: r.slug,
    title: r.title,
    score: r.matchCount,
    snippet: clip(r.matches[0]?.excerpt ?? "", LIMITS.snippetChars),
  }));
}

function describe(note: ObsidianNote): string {
  const d = note.description?.trim() || (typeof note.frontmatter?.description === "string" ? note.frontmatter.description.trim() : "");
  if (d) return clip(d, LIMITS.snippetChars);
  const body = publishedBody(note)
    .replace(/^#{1,6}\s.*$/gm, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m = /^.*?[.!?](?=\s|$)/.exec(body);
  return clip(m ? m[0] : body, LIMITS.snippetChars);
}

export function neighbors(index: VaultIndex, ref: string, depth?: number) {
  const root = resolveNote(index, ref);
  const maxDepth = Math.min(Math.max(1, Math.floor(depth ?? 1) || 1), LIMITS.neighborDepth);
  const out: { slug: string; title: string; description: string; relation: "outgoing" | "backlink" | "tag"; distance: number }[] = [];
  const seen = new Set<string>([root.slug]);
  const add = (note: ObsidianNote | null, relation: "outgoing" | "backlink" | "tag", distance: number): boolean => {
    if (!note || seen.has(note.slug)) return false;
    if (out.length >= LIMITS.neighborMax) return false;
    seen.add(note.slug);
    out.push({ slug: note.slug, title: note.title, description: describe(note), relation, distance });
    return true;
  };
  let frontier = [root.slug];
  for (let d = 1; d <= maxDepth; d++) {
    const next: string[] = [];
    for (const slug of frontier) {
      for (const l of getOutgoingLinksForSlug(index, slug)) {
        if (l.resolved && l.targetSlug && add(getNoteBySlug(index, l.targetSlug), "outgoing", d)) next.push(l.targetSlug);
      }
      for (const b of getBacklinksForSlug(index, slug)) {
        if (add(getNoteBySlug(index, b.sourceSlug), "backlink", d)) next.push(b.sourceSlug);
      }
    }
    frontier = next;
  }
  if (out.length < LIMITS.neighborMax && root.tags.length) {
    const tags = new Set(root.tags);
    for (const n of Object.values(index.notesBySlug)) {
      if (n.tags.some((t) => tags.has(t))) add(n, "tag", 1);
    }
  }
  return out;
}

export function outline(index: VaultIndex, ref: string) {
  const note = resolveNote(index, ref);
  return {
    slug: note.slug,
    title: note.title,
    frontmatter: note.frontmatter,
    sections: splitSections(publishedBody(note)).map((s) => ({ key: s.key, heading: s.heading, level: s.level, chars: s.chars })),
  };
}

export function readSection(index: VaultIndex, ref: string, ledger: ReadLedger, sectionKey?: string) {
  const note = resolveNote(index, ref);
  const body = publishedBody(note);
  let text = body;
  let key: string | null = null;
  if (sectionKey !== undefined && sectionKey !== "") {
    const sections = splitSections(publishedBody(note));
    const s = sections.find((x) => x.key === sectionKey);
    if (!s) {
      throw new ToolError("bad_args", `Unknown section "${sectionKey}". Valid keys: ${sections.map((x) => x.key).join(", ")}`);
    }
    key = s.key;
    text = body.slice(s.start, s.end);
  }
  const ledgerKey = `${note.slug}#${key ?? ""}`;
  if (ledger.seen.has(ledgerKey)) {
    throw new ToolError("already_read", `Already read ${ledgerKey}`);
  }
  if (ledger.reads >= LIMITS.maxReads) {
    throw new ToolError("budget_exceeded", `Read limit of ${LIMITS.maxReads} reached`);
  }
  const truncated = text.length > LIMITS.sectionCap;
  const content = truncated ? text.slice(0, LIMITS.sectionCap) : text;
  if (ledger.chars + content.length > LIMITS.maxReadChars) {
    throw new ToolError("budget_exceeded", `Character budget of ${LIMITS.maxReadChars} would be exceeded`);
  }
  ledger.reads += 1;
  ledger.chars += content.length;
  ledger.seen.add(ledgerKey);
  return { slug: note.slug, key, content, truncated };
}
