"use client";

import { useState, useSyncExternalStore } from "react";
import { FileExplorer } from "@/components/layout/file-explorer";
import { MobileHeader } from "@/components/layout/mobile-header";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { StatusBar } from "@/components/layout/status-bar";
import { GraphView } from "@/components/obsidian/graph-view";
import { QuickSwitcher } from "@/components/search/quick-switcher";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type {
  BacklinkItem,
  GraphData,
  HeadingItem,
  NoteSummary,
  ObsidianNote,
  TreeNode,
} from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";

const DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

function subscribeDesktop(callback: () => void) {
  const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

function getDesktopSnapshot() {
  return window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function getDesktopServerSnapshot() {
  return false;
}

export interface WorkspaceShellProps {
  tree: TreeNode[];
  notes: NoteSummary[];
  currentNote: ObsidianNote;
  headings: HeadingItem[];
  backlinks: BacklinkItem[];
  graph: GraphData;
  children: React.ReactNode;
}

/**
 * Responsive Obsidian workspace shell:
 * - < 768px: MobileHeader + left/right Sheet drawers
 * - >= 768px: Ribbon + 3-column ResizablePanelGroup
 * - Global Graph Dialog + Ctrl/Cmd+K QuickSwitcher
 */
export function WorkspaceShell({
  tree,
  notes,
  currentNote,
  headings,
  backlinks,
  graph,
  children,
}: WorkspaceShellProps) {
  const mounted = useMounted();
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    getDesktopSnapshot,
    getDesktopServerSnapshot,
  );
  const [leftSheetOpen, setLeftSheetOpen] = useState(false);
  const [rightSheetOpen, setRightSheetOpen] = useState(false);

  const leftSidebarOpen = useWorkspaceStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const globalGraphOpen = useWorkspaceStore((s) => s.globalGraphOpen);
  const setGlobalGraphOpen = useWorkspaceStore((s) => s.setGlobalGraphOpen);

  const showDesktopPanels = mounted && isDesktop;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      <MobileHeader
        currentTitle={currentNote.title}
        onOpenLeft={() => setLeftSheetOpen(true)}
        onOpenRight={() => setRightSheetOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <Ribbon />

        {showDesktopPanels ? (
          <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
            {leftSidebarOpen && (
              <>
                <ResizablePanel
                  id="left-sidebar"
                  defaultSize="20%"
                  minSize="14%"
                  maxSize="35%"
                >
                  <FileExplorer tree={tree} currentSlug={currentNote.slug} />
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}

            <ResizablePanel id="main-content" defaultSize="60%" minSize="30%">
              <main id="workspace-main-scroll" className="h-full overflow-y-auto">
                {children}
              </main>
            </ResizablePanel>

            {rightSidebarOpen && (
              <>
                <ResizableHandle />
                <ResizablePanel
                  id="right-sidebar"
                  defaultSize="20%"
                  minSize="15%"
                  maxSize="35%"
                >
                  <RightSidebar
                    headings={headings}
                    backlinks={backlinks}
                    graph={graph}
                    currentSlug={currentNote.slug}
                  />
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        ) : (
          <main id="workspace-main-scroll" className="min-w-0 flex-1 overflow-y-auto">
            {children}
          </main>
        )}
      </div>

      <StatusBar
        backlinksCount={backlinks.length}
        wordCount={currentNote.wordCount}
        charCount={currentNote.charCount}
      />

      {/* Mobile Left Drawer: File Explorer */}
      <Sheet open={leftSheetOpen} onOpenChange={setLeftSheetOpen}>
        <SheetContent side="left" className="w-72 p-0" showCloseButton={false}>
          <SheetHeader className="sr-only">
            <SheetTitle>File Explorer</SheetTitle>
            <SheetDescription>Browse vault notes and folders</SheetDescription>
          </SheetHeader>
          <FileExplorer
            tree={tree}
            currentSlug={currentNote.slug}
            onNavigate={() => setLeftSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Mobile Right Drawer: Outline / Graph / Backlinks */}
      <Sheet open={rightSheetOpen} onOpenChange={setRightSheetOpen}>
        <SheetContent side="right" className="w-80 p-0" showCloseButton={false}>
          <SheetHeader className="sr-only">
            <SheetTitle>Note Context</SheetTitle>
            <SheetDescription>
              Outline, local graph, and backlinks
            </SheetDescription>
          </SheetHeader>
          <RightSidebar
            headings={headings}
            backlinks={backlinks}
            graph={graph}
            currentSlug={currentNote.slug}
            onNavigate={() => setRightSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Global Graph Modal */}
      <Dialog open={globalGraphOpen} onOpenChange={setGlobalGraphOpen}>
        <DialogContent className="flex h-[80vh] max-w-[calc(100%-2rem)] flex-col sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Vault Graph</DialogTitle>
            <DialogDescription>
              Click any node to navigate to that note.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-background">
            <GraphView
              graph={graph}
              currentSlug={currentNote.slug}
              onNodeClick={() => setGlobalGraphOpen(false)}
            />
          </div>
        </DialogContent>
      </Dialog>

      <QuickSwitcher notes={notes} />
    </div>
  );
}
