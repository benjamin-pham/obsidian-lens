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
import { HistoryView } from "@/components/history/history-view";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { useVault, VaultProvider } from "@/components/obsidian/vault-context";
import { PathContextMenu } from "@/components/layout/path-context-menu";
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
import type { VaultInfo } from "@/lib/obsidian/vault-registry";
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
  /** Canonical (NFC) name of the vault being browsed. */
  vault: string;
  /** Every vault in `knowledge/`. */
  vaults: VaultInfo[];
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
 * Everything renders inside `VaultProvider`, so descendants can `useVault()`.
 */
export function WorkspaceShell({ vault, vaults, ...props }: WorkspaceShellProps) {
  return (
    <VaultProvider vault={vault} vaults={vaults}>
      <WorkspaceShellContent {...props} />
    </VaultProvider>
  );
}

function WorkspaceShellContent({
  tree,
  notes,
  tagTree,
  graph,
  children,
}: Omit<WorkspaceShellProps, "vault" | "vaults">) {
  const vault = useVault();
  const mounted = useMounted();
  const { isGitRepo } = useGitHistoryStatus(vault);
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
  const historyViewActive = useWorkspaceStore((s) => s.historyViewActive);
  const setHistoryViewActive = useWorkspaceStore((s) => s.setHistoryViewActive);
  const openHistoryTab = useWorkspaceStore((s) => s.openHistoryTab);
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);
  const searchOpenNonce = useWorkspaceStore((s) => s.searchOpenNonce);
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
  const activeTitle = currentNote?.title ?? "Obsidian Lens";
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
    if (!isGitRepo && historyViewActive) {
      setHistoryViewActive(false);
    }
  }, [isGitRepo, historyViewActive, setHistoryViewActive]);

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
        isGitRepo &&
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "h"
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
        if (useWorkspaceStore.getState().historyViewActive) {
          setHistoryViewActive(false);
        } else {
          openHistoryTab({ scope: "vault" });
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
  }, [
    isGitRepo,
    openHistoryTab,
    openSearchWithQuery,
    setGlobalGraphActive,
    setHistoryViewActive,
  ]);

  const showDesktopPanels = mounted && isDesktop;
  const showHistoryView = mounted && historyViewActive && isGitRepo;
  const mainBody = (
    <>
      {showHistoryView && <HistoryView notes={notes} />}
      {!showHistoryView && isWorkspaceEmpty && <EmptyTabState />}
      <div
        className={isWorkspaceEmpty || showHistoryView ? "hidden" : "contents"}
      >
        {children}
      </div>
    </>
  );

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
                <main
                  id="workspace-main-scroll"
                  className="min-h-0 flex-1 overflow-y-auto"
                >
                  {mainBody}
                </main>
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
                    tree={tree}
                    currentSlug={activeSlug}
                    currentFilePath={currentNote?.filePath ?? null}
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
            {mainBody}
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
            tree={tree}
            currentSlug={activeSlug}
            currentFilePath={currentNote?.filePath ?? null}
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
      <PathContextMenu tree={tree} />
    </div>
  );
}
