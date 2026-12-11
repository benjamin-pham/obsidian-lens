"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  ChevronsDownUp,
  FileText,
  Folder,
  LayoutDashboard,
  Search,
  X,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { TreeNode } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { cn } from "cn";

export interface FileExplorerProps {
  tree: TreeNode[];
  currentSlug?: string;
  onNavigate?: () => void;
}

function filterTree(nodes: TreeNode[], query: string): TreeNode[] {
  if (!query) return nodes;
  const lower = query.toLowerCase();

  return nodes.reduce<TreeNode[]>((acc, node) => {
    if (node.type === "file") {
      if (node.name.toLowerCase().includes(lower)) {
        acc.push(node);
      }
      return acc;
    }

    const filteredChildren = filterTree(node.children ?? [], query);
    if (
      filteredChildren.length > 0 ||
      node.name.toLowerCase().includes(lower)
    ) {
      acc.push({
        ...node,
        children: filteredChildren,
      });
    }
    return acc;
  }, []);
}

interface TreeItemProps {
  node: TreeNode;
  depth: number;
  currentSlug?: string;
  expandedFolders: string[];
  forceExpand: boolean;
  onToggleFolder: (path: string) => void;
  onNavigate?: () => void;
}

function TreeItem({
  node,
  depth,
  currentSlug,
  expandedFolders,
  forceExpand,
  onToggleFolder,
  onNavigate,
}: TreeItemProps) {
  const vault = useVault();
  if (node.type === "file") {
    const isActive = currentSlug === node.slug;
    return (
      <Link
        href={noteHref(vault, node.slug)}
        onContextMenu={(e) => usePathMenuStore.getState().openPathMenu(e, { kind: "node", node })}
        onClick={() => onNavigate?.()}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className={cn(
          "flex items-center gap-1.5 rounded-md py-1 pr-2 text-sm transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          isActive
            ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
            : "text-sidebar-foreground/85",
        )}
      >
        {node.kind === "canvas" ? (
          <LayoutDashboard className="size-3.5 shrink-0 opacity-70" />
        ) : (
          <FileText className="size-3.5 shrink-0 opacity-70" />
        )}
        <span className="truncate">{node.name}</span>
      </Link>
    );
  }

  const isOpen = forceExpand || expandedFolders.includes(node.slug);

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={() => {
        if (!forceExpand) {
          onToggleFolder(node.slug);
        }
      }}
    >
      <CollapsibleTrigger
        render={
          <button
            type="button"
            onContextMenu={(e) => usePathMenuStore.getState().openPathMenu(e, { kind: "node", node })}
            style={{ paddingLeft: `${depth * 12 + 4}px` }}
            className="flex w-full items-center gap-1 rounded-md py-1 pr-2 text-left text-sm font-medium text-sidebar-foreground/90 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          />
        }
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-150",
            isOpen && "rotate-90",
          )}
        />
        <Folder className="size-3.5 shrink-0 opacity-70" />
        <span className="truncate">{node.name}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-0.5">
        {(node.children ?? []).map((child) => (
          <TreeItem
            key={`${child.type}:${child.slug}`}
            node={child}
            depth={depth + 1}
            currentSlug={currentSlug}
            expandedFolders={expandedFolders}
            forceExpand={forceExpand}
            onToggleFolder={onToggleFolder}
            onNavigate={onNavigate}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Vault file explorer with search filter and persisted collapsible folder tree.
 */
export function FileExplorer({
  tree,
  currentSlug,
  onNavigate,
}: FileExplorerProps) {
  const mounted = useMounted();
  const [query, setQuery] = useState("");
  const expandedFolders = useWorkspaceStore((s) => s.expandedFolders);
  const toggleFolder = useWorkspaceStore((s) => s.toggleFolder);
  const collapseAllFolders = useWorkspaceStore((s) => s.collapseAllFolders);

  const trimmedQuery = query.trim();
  const filteredTree = useMemo(
    () => filterTree(tree, trimmedQuery),
    [tree, trimmedQuery],
  );
  const safeExpandedFolders = mounted ? expandedFolders : [];

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-1 border-b border-sidebar-border p-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter vault files"
            className="h-7 pl-7 pr-7 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={collapseAllFolders}
                aria-label="Collapse all folders"
                // A filter forces every folder open, so collapsing would do nothing visible.
                disabled={trimmedQuery.length > 0 || safeExpandedFolders.length === 0}
                className="shrink-0 text-muted-foreground"
              />
            }
          >
            <ChevronsDownUp className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Collapse all</TooltipContent>
        </Tooltip>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <nav aria-label="Vault files" className="space-y-0.5 p-2">
          {filteredTree.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              No matching notes
            </p>
          ) : (
            filteredTree.map((node) => (
              <TreeItem
                key={`${node.type}:${node.slug}`}
                node={node}
                depth={0}
                currentSlug={currentSlug}
                expandedFolders={safeExpandedFolders}
                forceExpand={trimmedQuery.length > 0}
                onToggleFolder={toggleFolder}
                onNavigate={onNavigate}
              />
            ))
          )}
        </nav>
      </ScrollArea>
    </div>
  );
}
