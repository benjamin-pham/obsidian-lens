"use client";

import { useVault } from "@/components/obsidian/vault-context";
import Link from "next/link";
import { Bookmark, FileText, X } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { NoteSummary } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "cn";

export interface BookmarksPanelProps {
  notes: NoteSummary[];
  currentSlug?: string;
  onNavigate?: () => void;
}

/**
 * Displays user-bookmarked notes persisted in Zustand store.
 */
export function BookmarksPanel({
  notes,
  currentSlug,
  onNavigate,
}: BookmarksPanelProps) {
  const vault = useVault();
  const mounted = useMounted();
  const bookmarkedSlugs = useWorkspaceStore((s) => s.bookmarkedSlugs);
  const toggleBookmark = useWorkspaceStore((s) => s.toggleBookmark);

  const notesBySlug = new Map(notes.map((n) => [n.slug, n]));
  const visibleBookmarks = (mounted ? bookmarkedSlugs : [])
    .map((slug) => notesBySlug.get(slug))
    .filter((n): n is NoteSummary => n !== undefined);

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-1.5 border-b border-sidebar-border px-3 py-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Bookmark className="size-3.5" />
        <span>Bookmarks ({visibleBookmarks.length})</span>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Bookmarked notes" className="space-y-0.5 p-2">
          {visibleBookmarks.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              No bookmarked notes yet. Click the star icon on any note to bookmark it.
            </p>
          ) : (
            visibleBookmarks.map((note) => {
              const isActive = currentSlug === note.slug;
              return (
                <div
                  key={note.slug}
                  className={cn(
                    "group flex items-center justify-between gap-1 rounded-md px-2 py-1 text-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    isActive
                      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/85"
                  )}
                >
                  <Link
                    href={noteHref(vault, note.slug)}
                    onClick={onNavigate}
                    className="flex min-w-0 flex-1 items-center gap-1.5"
                  >
                    <FileText className="size-3.5 shrink-0 opacity-70" />
                    <span className="truncate">{note.title}</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => toggleBookmark(note.slug)}
                    aria-label={`Remove bookmark ${note.title}`}
                    className="rounded p-0.5 text-muted-foreground opacity-70 transition-opacity hover:text-foreground group-hover:opacity-100"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              );
            })
          )}
        </nav>
      </ScrollArea>
    </div>
  );
}
