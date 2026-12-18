"use client";

import { useVault } from "@/components/obsidian/vault-context";
import Link from "next/link";
import { ArrowUpLeft } from "lucide-react";
import type { BacklinkItem } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";

export interface BacklinksListProps {
  backlinks: BacklinkItem[];
  onNavigate?: () => void;
  onInternalLinkClick?: (slug: string) => void;
}

/**
 * Highlights the first case-insensitive occurrence of `term` inside `excerpt`.
 */
export function highlightExcerptTerm(excerpt: string, term?: string) {
  if (!term) return excerpt;
  const idx = excerpt.toLowerCase().indexOf(term.toLowerCase());
  if (idx === -1) return excerpt;
  return (
    <>
      <span>{excerpt.slice(0, idx)}</span>
      <mark className="obsidian-highlight rounded-sm bg-yellow-300/45 px-0.5 text-foreground dark:bg-yellow-500/30">
        {excerpt.slice(idx, idx + term.length)}
      </mark>
      <span>{excerpt.slice(idx + term.length)}</span>
    </>
  );
}

/**
 * Renders incoming backlinks with source note title and context excerpt.
 */
export function BacklinksList({
  backlinks,
  onNavigate,
  onInternalLinkClick,
}: BacklinksListProps) {
  const vault = useVault();
  if (backlinks.length === 0) {
    return (
      <p className="py-3 text-xs text-muted-foreground">
        No incoming backlinks to this note yet.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {backlinks.map((item) => (
        <li key={item.sourceSlug}>
          <Link
            href={noteHref(vault, item.sourceSlug)}
            onClick={(e) => {
              if (onInternalLinkClick && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                e.preventDefault();
                onInternalLinkClick(item.sourceSlug);
                return;
              }
              onNavigate?.();
            }}
            className="block rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/50"
          >
            <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
              <ArrowUpLeft className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{item.sourceTitle}</span>
            </div>
            {item.excerpt && (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                {highlightExcerptTerm(item.excerpt, item.matchedText)}
              </p>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
