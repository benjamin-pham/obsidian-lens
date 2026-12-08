"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyTabState } from "@/components/layout/empty-tab-state";
import { LeftSidebar } from "@/components/layout/left-sidebar";
import { MobileHeader } from "@/components/layout/mobile-header";
import { Ribbon } from "@/components/layout/ribbon";
import { RightSidebar } from "@/components/layout/right-sidebar";
import { StatusBar } from "@/components/layout/status-bar";
import { TabBar } from "@/components/layout/tab-bar";
import { GraphView } from "@/components/obsidian/graph-view";
import { SplitPane } from "@/components/obsidian/split-pane";
import { QuickSwitcher } from "@/components/search/quick-switcher";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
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
  GraphData,
  NoteSummary,
  TagTreeNode,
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
  tagTree: TagTreeNode[];
  graph: GraphData;
  children: React.ReactNode;
}

/**
 * Responsive Obsidian workspace shell:
 * - < 768px: MobileHeader + left/right Sheet drawers
 * - >= 768px: Ribbon + 3-column ResizablePanelGroup
 * - Global Graph tab + Ctrl/Cmd+K QuickSwitcher + EmptyTabState
 */
export function WorkspaceShell({
  tree,
  notes,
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
  const setGlobalGraphActive = useWorkspaceStore((s) => s.setGlobalGraphActive);
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);
  const searchOpenNonce = useWorkspaceStore((s) => s.searchOpenNonce);
  const splitNoteSlug = useWorkspaceStore((s) => s.splitNoteSlug);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeNoteContext = useWorkspaceStore((s) => s.activeNoteContext);

  const validSlugs = new Set(notes.map((n) => n.slug));
  const validOpenTabs = openTabs.filter((t) => validSlugs.has(t.slug));
  const isWorkspaceEmpty = mounted && validOpenTabs.length === 0;
  const hasActiveNote = mounted
    ? !isWorkspaceEmpty
    : Boolean(activeNoteContext.currentNote?.slug);

  const currentNote = hasActiveNote ? activeNoteContext.currentNote : null;
  const activeSlug = currentNote?.slug ?? "";
  const activeTitle = currentNote?.title ?? "Brainspace";
  const headings = hasActiveNote ? activeNoteContext.headings : [];
  const backlinks = hasActiveNote ? activeNoteContext.backlinks : [];
  const unlinkedMentions = hasActiveNote
    ? activeNoteContext.unlinkedMentions
    : [];
  const outgoingLinks = hasActiveNote ? activeNoteContext.outgoingLinks : [];
  const wordCount = currentNote?.wordCount ?? 0;
  const charCount = currentNote?.charCount ?? 0;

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
        setGlobalGraphActive(!useWorkspaceStore.getState().globalGraphActive);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openSearchWithQuery, setGlobalGraphActive]);

  const showDesktopPanels = mounted && isDesktop;

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground">
      <MobileHeader
        currentTitle={activeTitle}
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
                    currentSlug={activeSlug}
                  />
                </ResizablePanel>
                <ResizableHandle />
              </>
            )}

            <ResizablePanel id="main-content" defaultSize="60%" minSize="30%">
              <div className="flex h-full flex-col">
                <TabBar
                  currentSlug={activeSlug}
                  currentTitle={activeTitle}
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
                    <main
                      id="workspace-main-scroll"
                      className="h-full overflow-y-auto"
                    >
                      {isWorkspaceEmpty && <EmptyTabState />}
                      <div className={isWorkspaceEmpty ? "hidden" : "contents"}>
                        {children}
                      </div>
                    </main>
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
                    currentSlug={activeSlug}
                  />
                </ResizablePanel>
              </>
            )}
          </ResizablePanelGroup>
        ) : (
          <main
            id="workspace-main-scroll"
            className="min-w-0 flex-1 overflow-y-auto"
          >
            {isWorkspaceEmpty && <EmptyTabState />}
            <div className={isWorkspaceEmpty ? "hidden" : "contents"}>
              {children}
            </div>
          </main>
        )}
      </div>

      <StatusBar
        backlinksCount={backlinks.length}
        wordCount={wordCount}
        charCount={charCount}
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
            currentSlug={activeSlug}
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
            currentSlug={activeSlug}
            onNavigate={() => setRightSheetOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <Dialog
        open={mounted && globalGraphActive}
        onOpenChange={setGlobalGraphActive}
      >
        <DialogPortal>
          <DialogOverlay />
          <DialogPrimitive.Popup
            data-slot="dialog-content"
            className="fixed inset-[4vh_2.5vw] z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl outline-none"
          >
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-border px-4">
              <DialogTitle className="text-sm font-medium">
                Graph view
              </DialogTitle>
              <DialogDescription className="sr-only">
                Interactive global graph of all vault notes and tags
              </DialogDescription>
              <DialogClose
                render={
                  <Button variant="ghost" size="icon-sm" aria-label="Close" />
                }
              >
                <X className="size-4" />
              </DialogClose>
            </div>
            <div className="relative min-h-0 flex-1">
              <GraphView
                graph={graph}
                mode="global"
                currentSlug={activeSlug}
                onNodeClick={() => setGlobalGraphActive(false)}
              />
            </div>
          </DialogPrimitive.Popup>
        </DialogPortal>
      </Dialog>

      <QuickSwitcher notes={notes} />
    </div>
  );
}
