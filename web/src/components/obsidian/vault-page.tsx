import { cache } from "react";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { NoteReader } from "@/components/obsidian/note-reader";
import { parseNoteMarkdown } from "@/lib/obsidian/parser";
import type { NoteSummary, ObsidianNote, VaultIndex } from "@/lib/obsidian/types";
import {
  buildVaultIndex,
  getBacklinksForSlug,
  getNoteBySlug,
  getOutgoingLinksForSlug,
  getUnlinkedMentionsForSlug,
} from "@/lib/obsidian/vault";
import { notFound } from "next/navigation";

export const getCachedVaultIndex = cache(async () => buildVaultIndex());

const EMPTY_VAULT_NOTE: ObsidianNote = {
  slug: "",
  filePath: "",
  title: "Brainspace Vault",
  tags: [],
  aliases: [],
  rawContent: "",
  excerpt: "",
  frontmatter: {},
  wordCount: 0,
  charCount: 0,
};

export function decodeSlugSegments(segments?: string[]): string {
  if (!segments || segments.length === 0) {
    return "";
  }
  return segments
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/")
    .normalize("NFC");
}

export function resolveHomeNote(index: VaultIndex): ObsidianNote | null {
  const indexNote = getNoteBySlug(index, "index");
  if (indexNote) {
    return indexNote;
  }
  const allNotes = Object.values(index.notesBySlug);
  return allNotes[0] ?? null;
}

function toNoteSummaries(index: VaultIndex): NoteSummary[] {
  return Object.values(index.notesBySlug).map((note) => ({
    slug: note.slug,
    title: note.title,
    tags: note.tags,
    aliases: note.aliases,
    excerpt: note.excerpt,
  }));
}

export interface VaultNotePageProps {
  /** Undefined for `/`, or decoded slug string (empty string for `/notes`). */
  noteSlug?: string;
}

/**
 * Shared Server Component for `/` and `/notes/[[...slug]]`.
 * Indexes the vault, resolves the requested or home note, parses markdown,
 * and renders it inside `WorkspaceShell`.
 */
export async function VaultNotePage({ noteSlug }: VaultNotePageProps) {
  const index = await getCachedVaultIndex();
  const notes = toNoteSummaries(index);

  const isHomeRequest = noteSlug === undefined || noteSlug === "";
  const note = isHomeRequest
    ? resolveHomeNote(index)
    : getNoteBySlug(index, noteSlug);

  if (!note) {
    if (noteSlug !== undefined && noteSlug !== "") {
      notFound();
    }

    return (
      <WorkspaceShell
        tree={index.tree}
        notes={notes}
        currentNote={EMPTY_VAULT_NOTE}
        headings={[]}
        backlinks={[]}
        unlinkedMentions={[]}
        outgoingLinks={[]}
        tagTree={index.tagTree}
        graph={index.graph}
      >
        <div className="mx-auto flex max-w-2xl flex-col items-center justify-center px-6 py-24 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Brainspace Vault is Empty
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            No published Markdown notes were found in{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              brainspace/
            </code>
            . Add a <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">.md</code>{" "}
            file (without <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">draft: true</code>) to get started.
          </p>
        </div>
      </WorkspaceShell>
    );
  }

  const { html, headings } = await parseNoteMarkdown(
    note.rawContent,
    note.slug,
    index,
  );
  const backlinks = getBacklinksForSlug(index, note.slug);
  const unlinkedMentions = getUnlinkedMentionsForSlug(index, note.slug);
  const outgoingLinks = getOutgoingLinksForSlug(index, note.slug);

  return (
    <WorkspaceShell
      tree={index.tree}
      notes={notes}
      currentNote={note}
      headings={headings}
      backlinks={backlinks}
      unlinkedMentions={unlinkedMentions}
      outgoingLinks={outgoingLinks}
      tagTree={index.tagTree}
      graph={index.graph}
    >
      <NoteReader note={note} notes={notes} html={html} backlinks={backlinks} />
    </WorkspaceShell>
  );
}
