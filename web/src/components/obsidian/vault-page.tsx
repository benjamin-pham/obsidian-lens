import { cache } from "react";
import { EmptyTabState } from "@/components/layout/empty-tab-state";
import { ActiveNoteSync } from "@/components/obsidian/active-note-sync";
import { CanvasViewer } from "@/components/obsidian/canvas-viewer";
import { NoteReader } from "@/components/obsidian/note-reader";
import { renderCanvas, renderNote } from "@/lib/obsidian/render-cache";
import type {
  NoteSummary,
  ObsidianCanvas,
  ObsidianNote,
  VaultIndex,
} from "@/lib/obsidian/types";
import {
  getBacklinksForSlug,
  getCanvasBySlug,
  getNoteBySlug,
  getOutgoingLinksForSlug,
  getUnlinkedMentionsForSlug,
} from "@/lib/obsidian/vault";
import { decodeVaultParam } from "@/lib/obsidian/vault-api";
import { getVaultIndex, VaultNotFoundError } from "@/lib/obsidian/vault-registry";
import { notFound } from "next/navigation";
import { connection } from "next/server";

// The vault index is live data served from memory, so prerendering would
// otherwise complete with it and freeze note pages at build time. Wait for a
// request, as the filesystem reads of the old full rebuild did implicitly.
// An unknown vault name renders the 404 page.
export const getCachedVaultIndex = cache(async (vault: string): Promise<VaultIndex> => {
  await connection();
  try {
    return await getVaultIndex(vault);
  } catch (error) {
    if (error instanceof VaultNotFoundError) notFound();
    throw error;
  }
});

/**
 * The `[vault]` route param as a canonical (NFC) vault name; a malformed
 * percent-escape renders the 404 page. Existence is checked by the registry.
 */
export function vaultFromParam(raw: string): string {
  const vault = decodeVaultParam(raw);
  if (vault === null) notFound();
  return vault;
}

const EMPTY_VAULT_NOTE: ObsidianNote = {
  slug: "",
  filePath: "",
  title: "Knowledge Vault",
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

export function toNoteSummaries(index: VaultIndex): NoteSummary[] {
  const noteSummaries: NoteSummary[] = Object.values(index.notesBySlug).map(
    (note) => ({
      slug: note.slug,
      title: note.title,
      tags: note.tags,
      aliases: note.aliases,
      excerpt: note.excerpt,
      kind: "note",
    })
  );
  const canvasSummaries: NoteSummary[] = Object.values(
    index.canvasesBySlug ?? {}
  ).map((canvas) => ({
    slug: canvas.slug,
    title: canvas.title,
    tags: [],
    aliases: [],
    excerpt: "Obsidian Canvas",
    kind: "canvas",
  }));
  return [...noteSummaries, ...canvasSummaries];
}

/** Client DTO: the raw Markdown source must never enter the RSC payload. */
export function toClientNote(note: ObsidianNote): ObsidianNote {
  return { ...note, rawContent: "" };
}

/** Client DTO: the raw canvas JSON must never enter the RSC payload. */
export function toClientCanvas(canvas: ObsidianCanvas): ObsidianCanvas {
  return { ...canvas, rawJson: "" };
}

function toCanvasNoteDescriptor(canvas: ObsidianCanvas): ObsidianNote {
  return {
    slug: canvas.slug,
    filePath: canvas.filePath,
    title: canvas.title,
    tags: [],
    aliases: [],
    rawContent: "",
    excerpt: "Obsidian Canvas",
    frontmatter: {},
    wordCount: 0,
    charCount: 0,
  };
}

export interface VaultNotePageProps {
  /** Canonical (decoded, NFC) vault name. */
  vault: string;
  /** Undefined for `/v/<vault>`, or decoded slug string (empty string for `/v/<vault>/notes`). */
  noteSlug?: string;
  /** True when `/v/<vault>` is loaded while the user has closed all workspace tabs. */
  emptyWorkspace?: boolean;
}

/**
 * Shared Server Component for `/v/<vault>` and `/v/<vault>/notes/[[...slug]]`.
 * Indexes the vault, resolves the requested or home note, parses markdown,
 * and renders its content alongside `ActiveNoteSync`.
 */
export async function VaultNotePage({
  vault,
  noteSlug,
  emptyWorkspace = false,
}: VaultNotePageProps) {
  const isHomeRequest = noteSlug === undefined || noteSlug === "";
  if (isHomeRequest && emptyWorkspace) {
    return <EmptyTabState />;
  }

  const index = await getCachedVaultIndex(vault);
  const notes = toNoteSummaries(index);

  const note = isHomeRequest
    ? resolveHomeNote(index)
    : getNoteBySlug(index, noteSlug);

  if (!note) {
    const canvas = isHomeRequest
      ? Object.values(index.canvasesBySlug ?? {})[0] ?? null
      : getCanvasBySlug(index, noteSlug);

    if (canvas) {
      const parsed = await renderCanvas(index, canvas);
      return (
        <>
          <ActiveNoteSync
            isHome={isHomeRequest}
            currentNote={toCanvasNoteDescriptor(canvas)}
            headings={[]}
            backlinks={[]}
            unlinkedMentions={[]}
            outgoingLinks={[]}
          />
          <CanvasViewer canvas={toClientCanvas(canvas)} parsed={parsed} />
        </>
      );
    }

    if (noteSlug !== undefined && noteSlug !== "") {
      notFound();
    }

    return (
      <>
        <ActiveNoteSync
          currentNote={EMPTY_VAULT_NOTE}
          headings={[]}
          backlinks={[]}
          unlinkedMentions={[]}
          outgoingLinks={[]}
        />
        <div className="mx-auto flex max-w-2xl flex-col items-center justify-center px-6 py-24 text-center">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Knowledge Vault is Empty
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            No published Markdown notes were found in{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              knowledge/
            </code>
            . Add a <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">.md</code>{" "}
            file (without <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">draft: true</code>) to get started.
          </p>
        </div>
      </>
    );
  }

  const { html, headings } = await renderNote(index, note);
  const backlinks = getBacklinksForSlug(index, note.slug);
  const unlinkedMentions = getUnlinkedMentionsForSlug(index, note.slug);
  const outgoingLinks = getOutgoingLinksForSlug(index, note.slug);

  return (
    <>
      <ActiveNoteSync
        isHome={isHomeRequest}
        currentNote={toClientNote(note)}
        headings={headings}
        backlinks={backlinks}
        unlinkedMentions={unlinkedMentions}
        outgoingLinks={outgoingLinks}
      />
      <NoteReader note={toClientNote(note)} notes={notes} html={html} backlinks={backlinks} />
    </>
  );
}
