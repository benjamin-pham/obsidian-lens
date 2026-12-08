"use client";

import { useMemo, useState } from "react";
import { ArrowDownWideNarrow, ArrowUpAZ, ChevronRight, Hash } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import type { TagTreeNode } from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "cn";

export interface TagPaneProps {
  tagTree: TagTreeNode[];
  onNavigate?: () => void;
}

type SortMode = "alpha" | "count";

function sortNodes(nodes: TagTreeNode[], mode: SortMode): TagTreeNode[] {
  const sorted = [...nodes].sort((a, b) => {
    if (mode === "count" && a.count !== b.count) {
      return b.count - a.count;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return sorted.map((n) => ({
    ...n,
    children: sortNodes(n.children, mode),
  }));
}

interface TagNodeRowProps {
  node: TagTreeNode;
  depth: number;
  onSelect: (fullTag: string) => void;
}

function TagNodeRow({ node, depth, onSelect }: TagNodeRowProps) {
  const [open, setOpen] = useState(true);
  const hasChildren = node.children.length > 0;

  if (!hasChildren) {
    return (
      <button
        type="button"
        onClick={() => onSelect(node.fullTag)}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className="flex w-full items-center justify-between gap-2 rounded-md py-1 pr-2 text-left text-xs text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <Hash className="size-3 shrink-0 opacity-60" />
          <span className="truncate">#{node.name}</span>
        </span>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {node.count}
        </span>
      </button>
    );
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
        className="flex items-center gap-0.5 rounded-md pr-2 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <CollapsibleTrigger
          render={
            <button
              type="button"
              aria-label={`Toggle ${node.name}`}
              className="rounded p-1 text-muted-foreground hover:text-foreground"
            />
          }
        >
          <ChevronRight
            className={cn(
              "size-3 transition-transform duration-150",
              open && "rotate-90"
            )}
          />
        </CollapsibleTrigger>
        <button
          type="button"
          onClick={() => onSelect(node.fullTag)}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 py-1 text-left text-xs text-sidebar-foreground/90"
        >
          <span className="truncate font-medium">#{node.name}</span>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {node.count}
          </span>
        </button>
      </div>
      <CollapsibleContent className="space-y-0.5">
        {node.children.map((child) => (
          <TagNodeRow
            key={child.fullTag}
            node={child}
            depth={depth + 1}
            onSelect={onSelect}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Hierarchical Obsidian Tag Pane with A-Z / Count sorting and click-to-search.
 */
export function TagPane({ tagTree, onNavigate }: TagPaneProps) {
  const [sortMode, setSortMode] = useState<SortMode>("alpha");
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);

  const sortedTree = useMemo(
    () => sortNodes(tagTree, sortMode),
    [tagTree, sortMode]
  );

  const handleSelect = (fullTag: string) => {
    openSearchWithQuery(`tag:#${fullTag}`);
    onNavigate?.();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Tags
        </span>
        <button
          type="button"
          onClick={() => setSortMode((m) => (m === "alpha" ? "count" : "alpha"))}
          aria-label={
            sortMode === "alpha" ? "Sort tags by count" : "Sort tags alphabetically"
          }
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          {sortMode === "alpha" ? (
            <ArrowUpAZ className="size-3.5" />
          ) : (
            <ArrowDownWideNarrow className="size-3.5" />
          )}
          <span>{sortMode === "alpha" ? "A–Z" : "Count"}</span>
        </button>
      </div>

      {sortedTree.length === 0 ? (
        <p className="px-2 py-4 text-center text-xs text-muted-foreground">
          No tags in this vault
        </p>
      ) : (
        <div className="space-y-0.5">
          {sortedTree.map((node) => (
            <TagNodeRow
              key={node.fullTag}
              node={node}
              depth={0}
              onSelect={handleSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}
