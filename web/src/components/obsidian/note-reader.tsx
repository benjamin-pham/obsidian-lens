"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardCopy, Star, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BacklinksList } from "@/components/obsidian/backlinks-list";
import { NoteBreadcrumb } from "@/components/obsidian/note-breadcrumb";
import { NoteProse } from "@/components/obsidian/note-prose";
import { NoteProperties } from "@/components/obsidian/note-properties";
import { useVault } from "@/components/obsidian/vault-context";
import { CopiedToast } from "@/components/ui/copied-toast";
import { copyNoteMarkdown } from "@/lib/obsidian/note-markdown-client";
import { useMounted } from "@/lib/use-mounted";
import type {
  BacklinkItem,
  NoteSummary,
  ObsidianNote,
} from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useAgentStore } from "@/stores/agent-store";
import { applyQuoteHighlight, findQuoteRange } from "@/lib/agent/quote-match";
import { cn } from "cn";

export interface NoteReaderProps {
  note: ObsidianNote;
  notes: NoteSummary[];
  html: string;
  backlinks: BacklinkItem[];
  onInternalLinkClick?: (slug: string) => void;
}

/**
 * Renders a parsed Obsidian note with breadcrumb, properties, tags,
 * prose/callouts/KaTeX/Shiki HTML, code copy buttons, lightbox, hover preview,
 * hydrated Mermaid diagrams, and incoming backlinks.
 */
export function NoteReader({
  note,
  notes,
  html,
  backlinks,
  onInternalLinkClick,
}: NoteReaderProps) {
  const proseRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const vault = useVault();
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const dismissCopyMessage = useCallback(() => setCopyMessage(null), []);
  /** Whole note, or one heading section when `section` is given. */
  const copyMarkdown = useCallback(
    (section?: string) => {
      void copyNoteMarkdown(vault, note.slug, section).then((ok) =>
        setCopyMessage(ok ? "Copied Markdown" : "Copy failed")
      );
    },
    [vault, note.slug]
  );

  const readableLineLength = useWorkspaceStore((s) => s.readableLineLength);
  const bookmarkedSlugs = useWorkspaceStore((s) => s.bookmarkedSlugs);
  const toggleBookmark = useWorkspaceStore((s) => s.toggleBookmark);
  const openSearchWithQuery = useWorkspaceStore(
    (s) => s.openSearchWithQuery
  );

  const pendingHighlight = useAgentStore((s) => s.pendingHighlight);
  const clearHighlight = useAgentStore((s) => s.clearHighlight);
  /** Slug for which the last agent quote could not be found (banner). */
  const [quoteMissSlug, setQuoteMissSlug] = useState<string | null>(null);
  /** Undo function of the agent quote highlight currently shown. */
  const undoQuoteHighlightRef = useRef<(() => void) | null>(null);

  const clearQuoteHighlight = useCallback(() => {
    undoQuoteHighlightRef.current?.();
    undoQuoteHighlightRef.current = null;
  }, []);

  const isReadable = mounted ? readableLineLength : true;
  const isBookmarked = mounted && bookmarkedSlugs.includes(note.slug);

  // Drop the agent quote highlight/banner when the note or its HTML changes.
  useEffect(() => {
    return () => {
      clearQuoteHighlight();
      setQuoteMissSlug(null);
    };
  }, [html, note.slug, clearQuoteHighlight]);

  // Highlight the passage the agent quoted when it opens this note.
  useEffect(() => {
    if (!pendingHighlight || pendingHighlight.slug !== note.slug) return;
    const root = proseRef.current;
    if (!root) return;

    clearQuoteHighlight();
    const match = findQuoteRange(
      root,
      pendingHighlight.quote,
      pendingHighlight.heading
    );
    if (match) {
      undoQuoteHighlightRef.current = applyQuoteHighlight(root, match);
    }
    setQuoteMissSlug(match ? null : note.slug);
    clearHighlight();
  }, [html, note.slug, pendingHighlight, clearHighlight, clearQuoteHighlight]);

  return (
    <article
      className={cn(
        "mx-auto w-full px-4 py-8 sm:px-8",
        isReadable ? "max-w-3xl" : "max-w-none"
      )}
    >
      <header className="mb-8 border-b border-border pb-6">
        <NoteBreadcrumb
          filePath={note.filePath}
          title={note.title}
          notes={notes}
          onInternalLinkClick={onInternalLinkClick}
        />

        <div className="flex items-start justify-between gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {note.title}
          </h1>
          <div className="mt-1 flex shrink-0 gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => copyMarkdown()}
            aria-label="Copy as Markdown"
            title="Copy as Markdown"
          >
            <ClipboardCopy className="size-4 text-muted-foreground" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => toggleBookmark(note.slug)}
            aria-label={isBookmarked ? "Remove bookmark" : "Bookmark note"}
            aria-pressed={isBookmarked}
          >
            <Star
              className={cn(
                "size-4",
                isBookmarked
                  ? "fill-yellow-400 text-yellow-500"
                  : "text-muted-foreground"
              )}
            />
          </Button>
          </div>
        </div>
        {note.description && (
          <p className="mt-2 text-base text-muted-foreground">
            {note.description}
          </p>
        )}
        {note.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-1.5">
            {note.tags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => openSearchWithQuery(`tag:#${tag}`)}
                className="cursor-pointer"
              >
                <Badge variant="secondary" className="hover:bg-accent">
                  #{tag}
                </Badge>
              </button>
            ))}
          </div>
        )}

        <NoteProperties
          frontmatter={note.frontmatter}
          notes={notes}
          onInternalLinkClick={onInternalLinkClick}
        />
      </header>

      {quoteMissSlug === note.slug && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground"
        >
          <span>Quote not found</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss"
            onClick={() => setQuoteMissSlug(null)}
          >
            <X className="size-4" />
          </Button>
        </div>
      )}

      <NoteProse
        html={html}
        idPrefix={note.slug}
        proseRef={proseRef}
        onProseClick={clearQuoteHighlight}
        onInternalLinkClick={onInternalLinkClick}
        onCopySection={copyMarkdown}
      />
      <CopiedToast message={copyMessage} onDone={dismissCopyMessage} />

      <section
        aria-labelledby="backlinks-heading"
        className="mt-12 border-t border-border pt-6"
      >
        <h2
          id="backlinks-heading"
          className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Linked Mentions ({backlinks.length})
        </h2>
        <BacklinksList
          backlinks={backlinks}
          onInternalLinkClick={onInternalLinkClick}
        />
      </section>
    </article>
  );
}
