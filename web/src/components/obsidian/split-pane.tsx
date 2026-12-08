"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Maximize2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { NoteReader } from "@/components/obsidian/note-reader";
import { fetchNotePreview } from "@/lib/obsidian/note-preview-cache";
import type {
  NoteApiResponse,
  NoteSummary,
  ObsidianNote,
} from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface SplitPaneProps {
  slug: string;
  notes: NoteSummary[];
}

function toObsidianNote(data: NoteApiResponse): ObsidianNote {
  return {
    slug: data.slug,
    filePath: data.filePath,
    title: data.title,
    tags: data.tags,
    aliases: [],
    rawContent: "",
    excerpt: "",
    ...(data.description !== undefined ? { description: data.description } : {}),
    frontmatter: data.frontmatter,
    wordCount: data.wordCount,
    charCount: data.charCount,
  };
}

/**
 * Secondary split-view reading pane that loads a note via `fetchNotePreview`
 * and renders `NoteReader` with independent in-pane link navigation.
 */
export function SplitPane({ slug, notes }: SplitPaneProps) {
  const router = useRouter();
  const openSplitNote = useWorkspaceStore((s) => s.openSplitNote);
  const closeSplitNote = useWorkspaceStore((s) => s.closeSplitNote);

  const [settled, setSettled] = useState<{
    slug: string;
    data?: NoteApiResponse;
    error?: boolean;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetchNotePreview(slug, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSettled({ slug, data });
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        setSettled({ slug, error: true });
      });

    return () => controller.abort();
  }, [slug]);

  const data = settled?.slug === slug ? (settled.data ?? null) : null;
  const error = Boolean(settled?.slug === slug && settled.error);
  const loading = settled?.slug !== slug;

  const handleOpenInMain = () => {
    router.push(encodeNoteHref(slug));
    closeSplitNote();
  };

  return (
    <section
      aria-label="Split reading pane"
      className="flex h-full flex-col bg-background"
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border bg-sidebar/40 px-3">
        <span className="truncate text-xs font-medium text-foreground">
          {data?.title ?? slug}
        </span>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleOpenInMain}
                  aria-label="Open in main"
                />
              }
            >
              <Maximize2 className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">Open in main pane</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={closeSplitNote}
                  aria-label="Close split pane"
                />
              }
            >
              <X className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="bottom">Close split pane</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && (
          <div className="mx-auto max-w-2xl space-y-3 px-6 py-8">
            <div className="h-7 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-4 w-full animate-pulse rounded bg-muted" />
            <div className="h-4 w-5/6 animate-pulse rounded bg-muted" />
          </div>
        )}

        {error && (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <p className="text-sm text-muted-foreground">
              Unable to load note &ldquo;{slug}&rdquo;.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={closeSplitNote}
            >
              Close
            </Button>
          </div>
        )}

        {data && (
          <NoteReader
            note={toObsidianNote(data)}
            notes={notes}
            html={data.html}
            backlinks={data.backlinks}
            onInternalLinkClick={(targetSlug) => {
              if (targetSlug.toLowerCase().endsWith(".canvas")) {
                router.push(encodeNoteHref(targetSlug));
                return;
              }
              openSplitNote(targetSlug);
            }}
          />
        )}
      </div>
    </section>
  );
}
