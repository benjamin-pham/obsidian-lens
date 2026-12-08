"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { LeftSidebar } from "@/components/layout/left-sidebar";
import { MobileHeader } from "@/components/layout/mobile-header";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { StatusBar } from "@/components/layout/status-bar";
import { TabBar } from "@/components/layout/tab-bar";
import { GraphView } from "@/components/obsidian/graph-view";
import { SplitPane } from "@/components/obsidian/split-pane";
import { QuickSwitcher } from "@/components/search/quick-switcher";
import { Button } from "@/components/ui/button";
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
  OutgoingLinkItem,
  TagTreeNode,
  TreeNode,
  UnlinkedMentionItem,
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
  unlinkedMentions: UnlinkedMentionItem[];
  outgoingLinks: OutgoingLinkItem[];
  tagTree: TagTreeNode[];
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
  unlinkedMentions,
  outgoingLinks,
  tagTree,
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
  const [dismissedSearchNonce, setDismissedSearchNonce] = useState(0);

  const leftSidebarOpen = useWorkspaceStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const globalGraphActive = useWorkspaceStore((s) => s.globalGraphActive);
  const openGlobalGraphTab = useWorkspaceStore((s) => s.openGlobalGraphTab);
  const setGlobalGraphActive = useWorkspaceStore((s) => s.setGlobalGraphActive);
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);
  const searchOpenNonce = useWorkspaceStore((s) => s.searchOpenNonce);
  const splitNoteSlug = useWorkspaceStore((s) => s.splitNoteSlug);
  const syncActiveNote = useWorkspaceStore((s) => s.syncActiveNote);

  useEffect(() => {
    syncActiveNote(currentNote.slug, currentNote.title);
  }, [currentNote.slug, currentNote.title, syncActiveNote]);

  const effectiveLeftSheetOpen =
    !isDesktop && (leftSheetOpen || searchOpenNonce > dismissedSearchNonce);

  const handleLeftSheetOpenChange = (open: boolean) => {
    setLeftSheetOpen(open);
    if (!open) {
      setDismissedSearchNonce(searchOpenNonce);
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        openSearchWithQuery(useWorkspaceStore.getState().searchQuery);
        if (!window.matchMedia(DESKTOP_MEDIA_QUERY).matches) {
          setLeftSheetOpen(true);
        }
        return;
      }

      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "g"
      ) {
        const target = event.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        event.preventDefault();
        openGlobalGraphTab();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openGlobalGraphTab, openSearchWithQuery]);

  const showDesktopPanels = mounted && isDesktop;
  const showGlobalGraph = mounted && globalGraphActive;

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
                  <LeftSidebar
                    tree={tree}
                    notes={notes}
                    currentSlug={currentNote.slug}
                  />
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}

            <ResizablePanel id="main-content" defaultSize="60%" minSize="30%">
              <div className="flex h-full flex-col">
                <TabBar
                  currentSlug={currentNote.slug}
                  currentTitle={currentNote.title}
                  notes={notes}
                />
                <ResizablePanelGroup
                  orientation="horizontal"
                  className="min-h-0 flex-1"
                >
                  <ResizablePanel
                    id="primary-reading-pane"
                    defaultSize="50%"
                    minSize="30%"
                  >
                    {showGlobalGraph ? (
                      <div className="h-full w-full">
                        <GraphView
                          graph={graph}
                          mode="global"
                          currentSlug={currentNote.slug}
                        />
                      </div>
                    ) : (
                      <main
                        id="workspace-main-scroll"
                        className="h-full overflow-y-auto"
                      >
                        {children}
                      </main>
                    )}
                  </ResizablePanel>
                  {mounted && splitNoteSlug && (
                    <>
                      <ResizableHandle />
                      <ResizablePanel
                        id="split-reading-pane"
                        defaultSize="50%"
                        minSize="25%"
                      >
                        <SplitPane slug={splitNoteSlug} notes={notes} />
                      </ResizablePanel>
                    </>
                  )}
                </ResizablePanelGroup>
              </div>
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
                    unlinkedMentions={unlinkedMentions}
                    outgoingLinks={outgoingLinks}
                    tagTree={tagTree}
                    graph={graph}
                    currentSlug={currentNote.slug}
                  />
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        ) : showGlobalGraph ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-muted/30 px-3 text-xs">
              <span className="font-medium">Graph view</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setGlobalGraphActive(false)}
                className="h-6 px-2 text-xs"
              >
                Back to note
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              <GraphView
                graph={graph}
                mode="global"
                currentSlug={currentNote.slug}
              />
            </div>
          </div>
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
      <Sheet open={effectiveLeftSheetOpen} onOpenChange={handleLeftSheetOpenChange}>
        <SheetContent side="left" className="w-72 p-0" showCloseButton={false}>
          <SheetHeader className="sr-only">
            <SheetTitle>File Explorer</SheetTitle>
            <SheetDescription>Browse vault notes and folders</SheetDescription>
          </SheetHeader>
          <LeftSidebar
            tree={tree}
            notes={notes}
            currentSlug={currentNote.slug}
            onNavigate={() => handleLeftSheetOpenChange(false)}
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
            unlinkedMentions={unlinkedMentions}
            outgoingLinks={outgoingLinks}
            tagTree={tagTree}
            graph={graph}
            currentSlug={currentNote.slug}
            onNavigate={() => setRightSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <QuickSwitcher notes={notes} />
    </div>
  );
}
