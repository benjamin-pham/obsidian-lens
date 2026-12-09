"use client";

import { Bookmark, FolderTree, Search } from "lucide-react";
import { BookmarksPanel } from "@/components/layout/bookmarks-panel";
import { FileExplorer } from "@/components/layout/file-explorer";
import { VaultSwitcher } from "@/components/layout/vault-switcher";
import { SearchPanel } from "@/components/search/search-panel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { NoteSummary, TreeNode } from "@/lib/obsidian/types";
import { useMounted } from "@/lib/use-mounted";
import {
  type LeftPanelTab,
  useWorkspaceStore,
} from "@/stores/workspace-store";

export interface LeftSidebarProps {
  tree: TreeNode[];
  notes: NoteSummary[];
  currentSlug?: string;
  onNavigate?: () => void;
}

/**
 * Obsidian Desktop-style Left Sidebar with Files, Search, and Bookmarks tabs.
 */
export function LeftSidebar({
  tree,
  notes,
  currentSlug,
  onNavigate,
}: LeftSidebarProps) {
  const mounted = useMounted();
  const leftPanelTab = useWorkspaceStore((s) => s.leftPanelTab);
  const setLeftPanelTab = useWorkspaceStore((s) => s.setLeftPanelTab);

  const activeTab: LeftPanelTab = mounted ? leftPanelTab : "files";

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => setLeftPanelTab(value as LeftPanelTab)}
      className="flex h-full flex-col bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-11 shrink-0 items-center border-b border-sidebar-border px-2">
        <TabsList className="w-full">
          <Tooltip>
            <TooltipTrigger
              render={
                <TabsTrigger value="files" aria-label="Files" className="text-xs">
                  <FolderTree className="size-3.5" />
                </TabsTrigger>
              }
            />
            <TooltipContent side="bottom">File Explorer</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <TabsTrigger value="search" aria-label="Search" className="text-xs">
                  <Search className="size-3.5" />
                </TabsTrigger>
              }
            />
            <TooltipContent side="bottom">Search (Ctrl/Cmd + Shift + F)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <TabsTrigger
                  value="bookmarks"
                  aria-label="Bookmarks"
                  className="text-xs"
                >
                  <Bookmark className="size-3.5" />
                </TabsTrigger>
              }
            />
            <TooltipContent side="bottom">Bookmarks</TooltipContent>
          </Tooltip>
        </TabsList>
      </div>

      <TabsContent value="files" className="min-h-0 flex-1">
        <FileExplorer
          tree={tree}
          currentSlug={currentSlug}
          onNavigate={onNavigate}
        />
      </TabsContent>

      <TabsContent value="search" className="min-h-0 flex-1">
        <SearchPanel onNavigate={onNavigate} />
      </TabsContent>

      <TabsContent value="bookmarks" className="min-h-0 flex-1">
        <BookmarksPanel
          notes={notes}
          currentSlug={currentSlug}
          onNavigate={onNavigate}
        />
      </TabsContent>

      <div className="shrink-0 border-t border-sidebar-border p-2">
        <VaultSwitcher className="w-full" />
      </div>
    </Tabs>
  );
}
