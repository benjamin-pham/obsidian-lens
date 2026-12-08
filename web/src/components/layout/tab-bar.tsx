"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
  GitFork,
  Pin,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { NoteSummary } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import {
  GLOBAL_GRAPH_TAB_SLUG,
  useWorkspaceStore,
  type WorkspaceTab,
} from "@/stores/workspace-store";
import { cn } from "cn";

export interface TabBarProps {
  currentSlug: string;
  currentTitle: string;
  notes: NoteSummary[];
}

/**
 * Obsidian-style desktop Tab Bar with Back/Forward history, Pin/Unpin, Close,
 * middle-click close, and Split Right toggle.
 */
export function TabBar({ currentSlug, currentTitle, notes }: TabBarProps) {
  const router = useRouter();
  const mounted = useMounted();

  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const historyStack = useWorkspaceStore((s) => s.historyStack);
  const historyIndex = useWorkspaceStore((s) => s.historyIndex);
  const splitNoteSlug = useWorkspaceStore((s) => s.splitNoteSlug);
  const globalGraphActive = useWorkspaceStore((s) => s.globalGraphActive);
  const setGlobalGraphActive = useWorkspaceStore((s) => s.setGlobalGraphActive);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const togglePinTab = useWorkspaceStore((s) => s.togglePinTab);
  const goBack = useWorkspaceStore((s) => s.goBack);
  const goForward = useWorkspaceStore((s) => s.goForward);
  const openSplitNote = useWorkspaceStore((s) => s.openSplitNote);
  const closeSplitNote = useWorkspaceStore((s) => s.closeSplitNote);

  const validSlugs = new Set(notes.map((n) => n.slug));
  const rawTabs: WorkspaceTab[] = mounted
    ? openTabs.filter(
        (t) => t.slug === GLOBAL_GRAPH_TAB_SLUG || validSlugs.has(t.slug)
      )
    : [];

  const displayTabs: WorkspaceTab[] = mounted
    ? rawTabs
    : currentSlug
      ? [{ slug: currentSlug, title: currentTitle }]
      : [];

  const isCanvas = currentSlug.toLowerCase().endsWith(".canvas");
  const canGoBack = mounted && historyIndex > 0;
  const canGoForward = mounted && historyIndex < historyStack.length - 1;
  const isSplitOpen = mounted && splitNoteSlug !== null;

  const handleBack = () => {
    const prevSlug = goBack();
    if (prevSlug) {
      router.push(encodeNoteHref(prevSlug));
    }
  };

  const handleForward = () => {
    const nextSlug = goForward();
    if (nextSlug) {
      router.push(encodeNoteHref(nextSlug));
    }
  };

  const handleClose = (slug: string) => {
    const nextSlug = closeTab(slug, currentSlug, validSlugs);
    if (nextSlug) {
      router.push(encodeNoteHref(nextSlug));
    } else if (useWorkspaceStore.getState().openTabs.length === 0) {
      router.push("/");
    }
  };

  const handleSplitToggle = () => {
    if (isSplitOpen) {
      closeSplitNote();
    } else if (currentSlug && !isCanvas) {
      openSplitNote(currentSlug);
    }
  };

  return (
    <div
      role="region"
      aria-label="Workspace tabs"
      className="hidden h-9 shrink-0 items-center gap-1 border-b border-border bg-sidebar/60 px-2 md:flex"
    >
      <div className="flex shrink-0 items-center gap-0.5">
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

      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-1">
        {displayTabs.map((tab) => {
          const isGraphTab = tab.slug === GLOBAL_GRAPH_TAB_SLUG;
          const isActive = isGraphTab
            ? mounted && globalGraphActive
            : (!mounted || !globalGraphActive) && tab.slug === currentSlug;
          return (
            <div
              key={tab.slug}
              onAuxClick={(e) => {
                if (e.button === 1 && !tab.pinned) {
                  e.preventDefault();
                  handleClose(tab.slug);
                }
              }}
              className={cn(
                "group flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-xs transition-colors",
                isActive
                  ? "border-border bg-background font-medium text-foreground shadow-xs"
                  : "border-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              {isGraphTab ? (
                <button
                  type="button"
                  onClick={() => setGlobalGraphActive(true)}
                  className="inline-flex max-w-[160px] items-center gap-1 truncate"
                >
                  <GitFork className="size-3 shrink-0" />
                  <span className="truncate">{tab.title}</span>
                </button>
              ) : (
                <Link
                  href={encodeNoteHref(tab.slug)}
                  onClick={() => setGlobalGraphActive(false)}
                  className="max-w-[160px] truncate"
                >
                  {tab.title}
                </Link>
              )}

              <button
                type="button"
                onClick={() => togglePinTab(tab.slug)}
                aria-label={tab.pinned ? `Unpin ${tab.title}` : `Pin ${tab.title}`}
                className={cn(
                  "rounded p-0.5 transition-opacity hover:text-foreground",
                  tab.pinned
                    ? "text-primary opacity-100"
                    : "opacity-0 group-hover:opacity-70 focus:opacity-100"
                )}
              >
                <Pin className="size-3" />
              </button>

              {!tab.pinned && (
                <button
                  type="button"
                  onClick={() => handleClose(tab.slug)}
                  aria-label={`Close ${tab.title}`}
                  className="rounded p-0.5 opacity-60 transition-opacity hover:text-foreground group-hover:opacity-100"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleSplitToggle}
              disabled={!isSplitOpen && (isCanvas || displayTabs.length === 0)}
              aria-label={isSplitOpen ? "Close split view" : "Split right"}
              aria-pressed={isSplitOpen}
              className={cn(
                "shrink-0",
                isSplitOpen && "bg-sidebar-accent text-sidebar-accent-foreground"
              )}
            />
          }
        >
          <Columns2 className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {isSplitOpen ? "Close split view" : "Split right"}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
