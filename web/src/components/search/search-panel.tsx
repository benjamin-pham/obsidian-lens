"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, FileText, Search, X } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { SearchApiResponse, SearchMatch } from "@/lib/obsidian/types";
import { noteHref, searchApiHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface SearchPanelProps {
  onNavigate?: () => void;
}

function renderHighlightedExcerpt(match: SearchMatch) {
  const { excerpt, matchStart, matchEnd } = match;
  if (matchEnd <= matchStart || matchStart < 0 || matchEnd > excerpt.length) {
    return <span>{excerpt}</span>;
  }
  return (
    <>
      <span>{excerpt.slice(0, matchStart)}</span>
      <mark className="obsidian-highlight rounded-sm bg-yellow-300/50 px-0.5 text-foreground dark:bg-yellow-500/30">
        {excerpt.slice(matchStart, matchEnd)}
      </mark>
      <span>{excerpt.slice(matchEnd)}</span>
    </>
  );
}

/**
 * Full-text Obsidian search panel with 200ms debounce, AbortController cancellation,
 * and collapsible highlighted match results.
 */
export function SearchPanel({ onNavigate }: SearchPanelProps) {
  const vault = useVault();
  const searchQuery = useWorkspaceStore((s) => s.searchQuery);
  const setSearchQuery = useWorkspaceStore((s) => s.setSearchQuery);
  const leftPanelTab = useWorkspaceStore((s) => s.leftPanelTab);

  const inputRef = useRef<HTMLInputElement>(null);
  const [settled, setSettled] = useState<{
    query: string;
    data?: SearchApiResponse;
    error?: boolean;
  } | null>(null);

  const trimmed = searchQuery.trim();
  const data =
    trimmed.length > 0 && settled?.query === trimmed
      ? (settled.data ?? null)
      : null;
  const error = Boolean(
    trimmed.length > 0 && settled?.query === trimmed && settled.error
  );
  const loading = Boolean(trimmed.length > 0 && settled?.query !== trimmed);

  useEffect(() => {
    if (leftPanelTab === "search") {
      inputRef.current?.focus();
    }
  }, [leftPanelTab]);

  useEffect(() => {
    if (!trimmed) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(searchApiHref(vault, trimmed), {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as SearchApiResponse;
        })
        .then((payload) => {
          if (controller.signal.aborted) return;
          setSettled({ query: trimmed, data: payload });
        })
        .catch((err) => {
          if (controller.signal.aborted || err?.name === "AbortError") return;
          setSettled({ query: trimmed, error: true });
        });
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, vault]);

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="border-b border-sidebar-border p-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <Input
            ref={inputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search vault..."
            aria-label="Search vault content"
            className="h-7 pl-7 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <p className="mt-1.5 text-[10px] text-muted-foreground">
          Try <code>tag:#tag</code>, <code>path:folder</code>, <code>&quot;phrase&quot;</code>
        </p>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {!trimmed && (
            <p className="px-2 py-6 text-center text-xs text-muted-foreground">
              Enter keywords to search across all notes
            </p>
          )}

          {loading && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              Searching...
            </p>
          )}

          {error && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              Failed to search vault
            </p>
          )}

          {data && (
            <>
              <div className="mb-2 px-1 text-[11px] text-muted-foreground">
                {data.totalNotes} {data.totalNotes === 1 ? "result" : "results"} (
                {data.totalMatches} matches)
              </div>

              {data.results.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                  No matches found
                </p>
              ) : (
                <div className="space-y-1.5">
                  {data.results.map((item) => (
                    <Collapsible
                      key={item.slug}
                      defaultOpen
                      className="rounded-md border border-sidebar-border/70 bg-background/40"
                    >
                      <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                        <div className="flex min-w-0 flex-1 items-center gap-1">
                          <CollapsibleTrigger
                            render={
                              <button
                                type="button"
                                aria-label={`Toggle ${item.title} matches`}
                                className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                              />
                            }
                          >
                            <ChevronDown className="size-3 shrink-0 opacity-70" />
                          </CollapsibleTrigger>
                          <Link
                            href={noteHref(vault, item.slug)}
                            onClick={onNavigate}
                            className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-foreground hover:text-primary"
                          >
                            <FileText className="size-3 shrink-0 opacity-70" />
                            <span className="truncate">{item.title}</span>
                          </Link>
                        </div>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {item.matchCount}
                        </span>
                      </div>

                      {item.matches.length > 0 && (
                        <CollapsibleContent className="space-y-1 border-t border-sidebar-border/50 px-2 py-1.5">
                          {item.matches.map((m, idx) => (
                            <Link
                              key={`${item.slug}-${idx}`}
                              href={noteHref(vault, item.slug)}
                              onClick={onNavigate}
                              className="block rounded px-1.5 py-1 text-[11px] leading-relaxed text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                            >
                              {renderHighlightedExcerpt(m)}
                            </Link>
                          ))}
                        </CollapsibleContent>
                      )}
                    </Collapsible>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
