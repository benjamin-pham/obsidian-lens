"use client";

import { useVault } from "@/components/obsidian/vault-context";
import Link from "next/link";
import { ChevronRight, Folder } from "lucide-react";
import type { NoteSummary } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface NoteBreadcrumbProps {
  filePath: string;
  title: string;
  notes: NoteSummary[];
  onInternalLinkClick?: (slug: string) => void;
}

/**
 * Displays the folder hierarchy of a note above its title.
 * Clicking a folder reveals it in the FileExplorer and navigates if an index note exists.
 */
export function NoteBreadcrumb({
  filePath,
  title,
  notes,
  onInternalLinkClick,
}: NoteBreadcrumbProps) {
  const vault = useVault();
  const expandFolder = useWorkspaceStore((s) => s.expandFolder);
  const setLeftSidebarOpen = useWorkspaceStore((s) => s.setLeftSidebarOpen);

  if (!filePath) return null;

  const cleanPath = filePath.replace(/\.md$/i, "");
  const parts = cleanPath.split("/").filter(Boolean);
  const folderSegments = parts.slice(0, -1);

  if (folderSegments.length === 0) {
    return null;
  }

  const slugSet = new Set(notes.map((n) => n.slug));

  const handleFolderClick = (folderPath: string) => {
    expandFolder(folderPath);
    setLeftSidebarOpen(true);
  };

  return (
    <nav
      aria-label="Note breadcrumb"
      className="mb-3 flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
    >
      {folderSegments.map((segment, idx) => {
        const folderPath = folderSegments.slice(0, idx + 1).join("/");
        const hasIndexNote = slugSet.has(folderPath);

        return (
          <span key={folderPath} className="flex items-center gap-1">
            {idx > 0 && <ChevronRight className="size-3 opacity-60" />}
            {hasIndexNote ? (
              <Link
                href={noteHref(vault, folderPath)}
                onClick={(e) => {
                  if (
                    onInternalLinkClick &&
                    !e.metaKey &&
                    !e.ctrlKey &&
                    !e.shiftKey
                  ) {
                    e.preventDefault();
                    onInternalLinkClick(folderPath);
                    return;
                  }
                  handleFolderClick(folderPath);
                }}
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
              >
                <Folder className="size-3 opacity-70" />
                <span>{segment}</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => handleFolderClick(folderPath)}
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
              >
                <Folder className="size-3 opacity-70" />
                <span>{segment}</span>
              </button>
            )}
          </span>
        );
      })}
      <ChevronRight className="size-3 opacity-60" />
      <span className="truncate font-medium text-foreground/80">{title}</span>
    </nav>
  );
}
