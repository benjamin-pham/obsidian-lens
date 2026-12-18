"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  FileText,
  History,
  PanelLeft,
  PanelRight,
  Pin,
  X,
} from "lucide-react";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { NoteSummary } from "@/lib/obsidian/types";
import { noteHref, vaultHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import {
  HISTORY_TAB_SLUG,
  useWorkspaceStore,
  type WorkspaceTab,
} from "@/stores/workspace-store";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { cn } from "cn";

export interface TabBarProps {
  currentSlug: string;
  currentTitle: string;
  notes: NoteSummary[];
}

/**
 * Obsidian-style desktop Tab Bar with Left/Right sidebar toggles at the outer edges,
 * Back/Forward history, Obsidian-style connected tabs, and Open Tabs dropdown.
 */
export function TabBar({ currentSlug, currentTitle, notes }: TabBarProps) {
  const vault = useVault();
  const router = useRouter();
  const mounted = useMounted();
  const { isGitRepo } = useGitHistoryStatus(vault);
  const [menuOpen, setMenuOpen] = useState(false);
  const activeTabRef = useRef<HTMLDivElement>(null);

  const historyViewActive = useWorkspaceStore((s) => s.historyViewActive);
  const setHistoryViewActive = useWorkspaceStore((s) => s.setHistoryViewActive);
  const closeHistoryTab = useWorkspaceStore((s) => s.closeHistoryTab);
  const isHistoryActive = mounted && isGitRepo && historyViewActive;

  useEffect(() => {
    activeTabRef.current?.scrollIntoView?.({
      inline: "nearest",
      block: "nearest",
    });
  }, [currentSlug, isHistoryActive]);

  const leftSidebarOpen = useWorkspaceStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const toggleLeftSidebar = useWorkspaceStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const historyStack = useWorkspaceStore((s) => s.historyStack);
  const historyIndex = useWorkspaceStore((s) => s.historyIndex);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const closeAllTabs = useWorkspaceStore((s) => s.closeAllTabs);
  const bookmarkTabs = useWorkspaceStore((s) => s.bookmarkTabs);
  const togglePinTab = useWorkspaceStore((s) => s.togglePinTab);
  const goBack = useWorkspaceStore((s) => s.goBack);
  const goForward = useWorkspaceStore((s) => s.goForward);

  const validSlugs = new Set(notes.map((n) => n.slug));
  const isHistoryTab = (tab: WorkspaceTab) => tab.slug === HISTORY_TAB_SLUG;
  const rawTabs: WorkspaceTab[] = mounted
    ? openTabs.filter(
        (t) => (isHistoryTab(t) && isGitRepo) || validSlugs.has(t.slug)
      )
    : [];

  const displayTabs: WorkspaceTab[] = mounted
    ? rawTabs
    : currentSlug
      ? [{ slug: currentSlug, title: currentTitle }]
      : [];

  const isTabActive = (tab: WorkspaceTab) =>
    isHistoryTab(tab)
      ? isHistoryActive
      : !isHistoryActive && tab.slug === currentSlug;

  const noteTabs = displayTabs.filter((t) => !isHistoryTab(t));

  const canGoBack = mounted && historyIndex > 0;
  const canGoForward = mounted && historyIndex < historyStack.length - 1;

  const handleBack = () => {
    const prevSlug = goBack();
    if (prevSlug) {
      router.push(noteHref(vault, prevSlug));
    }
  };

  const handleForward = () => {
    const nextSlug = goForward();
    if (nextSlug) {
      router.push(noteHref(vault, nextSlug));
    }
  };

  const handleClose = (slug: string) => {
    if (slug === HISTORY_TAB_SLUG) {
      closeHistoryTab();
      return;
    }
    const nextSlug = closeTab(slug, currentSlug, validSlugs);
    if (nextSlug) {
      router.push(noteHref(vault, nextSlug));
    } else {
      const hasRemainingNoteTabs = useWorkspaceStore
        .getState()
        .openTabs.some((t) => validSlugs.has(t.slug));
      if (!hasRemainingNoteTabs) {
        router.push(vaultHref(vault));
      }
    }
  };

  const handleCloseAll = () => {
    const nextSlug = closeAllTabs(currentSlug, validSlugs);
    if (nextSlug) {
      router.push(noteHref(vault, nextSlug));
    } else {
      const hasRemainingNoteTabs = useWorkspaceStore
        .getState()
        .openTabs.some((t) => validSlugs.has(t.slug));
      if (!hasRemainingNoteTabs) {
        router.push(vaultHref(vault));
      }
    }
  };

  return (
    <div
      role="region"
      aria-label="Workspace tabs"
      className="hidden h-11 shrink-0 items-center gap-1 border-b border-border bg-sidebar px-1.5 md:flex"
    >
      <div className="flex shrink-0 items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={toggleLeftSidebar}
                aria-label="Toggle left sidebar"
                aria-pressed={mounted ? leftSidebarOpen : undefined}
                className={cn(
                  mounted &&
                    leftSidebarOpen &&
                    "bg-sidebar-accent text-sidebar-accent-foreground"
                )}
              />
            }
          >
            <PanelLeft className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Toggle left sidebar</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={handleBack}
                disabled={!canGoBack}
                aria-label="Go back"
              />
            }
          >
            <ArrowLeft className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Back</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={handleForward}
                disabled={!canGoForward}
                aria-label="Go forward"
              />
            }
          >
            <ArrowRight className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Forward</TooltipContent>
        </Tooltip>
      </div>

      <div className="-mb-px flex h-[calc(100%+1px)] min-w-0 flex-1 items-end overflow-x-auto overflow-y-hidden pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {displayTabs.map((tab, idx) => {
          const historyTab = isHistoryTab(tab);
          const isActive = isTabActive(tab);
          const prevActive = idx > 0 && isTabActive(displayTabs[idx - 1]);

          return (
            <div
              key={tab.slug}
              className={cn(
                "@container flex h-full max-w-[180px] flex-1 items-end",
                isActive ? "min-w-[110px]" : "min-w-[44px]"
              )}
            >
              {idx > 0 && !isActive && !prevActive && (
                <span
                  aria-hidden="true"
                  className="mb-2 h-4 w-px shrink-0 bg-foreground/20"
                />
              )}
              <div
                ref={isActive ? activeTabRef : undefined}
                onContextMenu={(e) => {
                  if (!historyTab) {
                    usePathMenuStore.getState().openPathMenu(e, { kind: "slug", slug: tab.slug });
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && !tab.pinned) {
                    e.preventDefault();
                    handleClose(tab.slug);
                  }
                }}
                className={cn(
                  "group relative flex w-full min-w-0 items-center gap-1 px-1.5 text-xs transition-colors @[110px]:px-2.5",
                  isActive
                    ? "z-10 h-full rounded-t-lg border border-b-0 border-border bg-background font-medium text-foreground"
                    : "mb-[5px] h-[calc(100%-5px)] rounded-md text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground"
                )}
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      historyTab ? (
                        <button
                          type="button"
                          onClick={() => setHistoryViewActive(true)}
                          className="flex min-w-0 flex-1 items-center gap-1.5 truncate py-1 text-left"
                        >
                          <History
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="truncate">{tab.title}</span>
                        </button>
                      ) : (
                        <Link
                          href={noteHref(vault, tab.slug)}
                          onClick={() => setHistoryViewActive(false)}
                          className="min-w-0 flex-1 truncate py-1"
                        >
                          {tab.title}
                        </Link>
                      )
                    }
                  />
                  <TooltipContent side="bottom">{tab.title}</TooltipContent>
                </Tooltip>

                {!historyTab && (
                  <button
                    type="button"
                    onClick={() => togglePinTab(tab.slug)}
                    aria-label={
                      tab.pinned ? `Unpin ${tab.title}` : `Pin ${tab.title}`
                    }
                    className={cn(
                      "shrink-0 rounded p-0.5 transition-opacity hover:text-foreground",
                      tab.pinned
                        ? "text-primary opacity-100"
                        : "opacity-0 group-hover:opacity-70 focus:opacity-100",
                      !isActive && !tab.pinned && "@max-[110px]:hidden"
                    )}
                  >
                    <Pin className="size-3" />
                  </button>
                )}

                {!tab.pinned && (
                  <button
                    type="button"
                    onClick={() => handleClose(tab.slug)}
                    aria-label={`Close ${tab.title}`}
                    className={cn(
                      "shrink-0 rounded p-0.5 transition-opacity hover:text-foreground group-hover:opacity-100 focus:opacity-100",
                      isActive ? "opacity-60" : "opacity-0 @max-[110px]:hidden"
                    )}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <Menu.Root
          open={menuOpen && displayTabs.length > 0}
          onOpenChange={setMenuOpen}
        >
          <Menu.Trigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={displayTabs.length === 0}
                aria-label="Open tabs"
              />
            }
          >
            <ChevronDown className="size-3.5" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner sideOffset={6} align="end" className="z-50">
              <Menu.Popup className="max-h-80 min-w-[200px] max-w-[280px] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none">
                <Menu.Item
                  onClick={() =>
                    bookmarkTabs(noteTabs.map((tab) => tab.slug))
                  }
                  disabled={noteTabs.length === 0}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs outline-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
                >
                  <Bookmark
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    Bookmark {noteTabs.length}{" "}
                    {noteTabs.length === 1 ? "tab" : "tabs"}...
                  </span>
                </Menu.Item>

                <Menu.Separator className="my-1 h-px bg-border" />

                <Menu.Item
                  onClick={handleCloseAll}
                  disabled={!displayTabs.some((tab) => !tab.pinned)}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs outline-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
                >
                  <X
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>Close all</span>
                </Menu.Item>

                <Menu.Separator className="my-1 h-px bg-border" />

                {displayTabs.map((tab) => {
                  const historyTab = isHistoryTab(tab);
                  const isActive = isTabActive(tab);
                  const Icon = historyTab ? History : FileText;
                  return (
                    <Menu.Item
                      key={tab.slug}
                      onClick={() => {
                        if (historyTab) {
                          setHistoryViewActive(true);
                        } else {
                          setHistoryViewActive(false);
                          router.push(noteHref(vault, tab.slug));
                        }
                      }}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs outline-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground",
                        isActive && "font-medium"
                      )}
                    >
                      <Icon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate">
                        {tab.title}
                      </span>
                      {tab.pinned && (
                        <Pin
                          className="size-3 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                      )}
                      {isActive && (
                        <Check
                          className="size-3.5 shrink-0 text-foreground"
                          aria-hidden="true"
                        />
                      )}
                    </Menu.Item>
                  );
                })}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={toggleRightSidebar}
                aria-label="Toggle right sidebar"
                aria-pressed={mounted ? rightSidebarOpen : undefined}
                className={cn(
                  mounted &&
                    rightSidebarOpen &&
                    "bg-sidebar-accent text-sidebar-accent-foreground"
                )}
              />
            }
          >
            <PanelRight className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="bottom">Toggle right sidebar</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
