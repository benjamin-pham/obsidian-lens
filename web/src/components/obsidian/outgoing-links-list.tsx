"use client";

import { useVault } from "@/components/obsidian/vault-context";
import Link from "next/link";
import { ArrowUpRight, FileWarning } from "lucide-react";
import type { OutgoingLinkItem } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";

export interface OutgoingLinksListProps {
  outgoingLinks: OutgoingLinkItem[];
  onNavigate?: () => void;
}

/**
 * Displays resolved and unresolved outgoing wikilinks for the active note.
 */
export function OutgoingLinksList({
  outgoingLinks,
  onNavigate,
}: OutgoingLinksListProps) {
  const vault = useVault();
  const resolved = outgoingLinks.filter((item) => item.resolved && item.targetSlug);
  const unresolved = outgoingLinks.filter((item) => !item.resolved);

  if (outgoingLinks.length === 0) {
    return (
      <p className="px-2 py-4 text-center text-xs text-muted-foreground">
        No outgoing links in this note
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Links ({resolved.length})
        </h3>
        {resolved.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">None</p>
        ) : (
          <ul className="space-y-1">
            {resolved.map((item) => (
              <li key={item.targetSlug}>
                <Link
                  href={noteHref(vault, item.targetSlug!)}
                  onClick={onNavigate}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                >
                  <ArrowUpRight className="size-3.5 shrink-0 opacity-70" />
                  <span className="truncate">{item.targetTitle}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {unresolved.length > 0 && (
        <div>
          <h3 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Unresolved ({unresolved.length})
          </h3>
          <ul className="space-y-1">
            {unresolved.map((item) => (
              <li
                key={item.rawTarget}
                className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground"
              >
                <FileWarning className="size-3.5 shrink-0 opacity-60" />
                <span className="truncate">{item.targetTitle}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
