"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronRight,
  GitFork,
  History,
  Link2,
  ListTree,
  MessageSquare,
  Tags,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ChatPanel } from "@/components/agent/chat-panel";
import { useAgentAvailability } from "@/components/agent/use-agent-availability";
import { FileHistorySidebar } from "@/components/history/file-history-sidebar";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { BacklinksList } from "@/components/obsidian/backlinks-list";
import { GraphView } from "@/components/obsidian/graph-view";
import { OutgoingLinksList } from "@/components/obsidian/outgoing-links-list";
import { TagPane } from "@/components/obsidian/tag-pane";
import type {
  BacklinkItem,
  GraphData,
  HeadingItem,
  OutgoingLinkItem,
  TagTreeNode,
  TreeNode,
  UnlinkedMentionItem,
} from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import {
  useWorkspaceStore,
  type RightPanelTab,
} from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";
import { cn } from "cn";

export interface RightSidebarProps {
  headings: HeadingItem[];
  backlinks: BacklinkItem[];
  unlinkedMentions: UnlinkedMentionItem[];
  outgoingLinks: OutgoingLinkItem[];
  tagTree: TagTreeNode[];
  graph: GraphData;
  tree?: TreeNode[];
  currentSlug?: string;
  currentFilePath?: string | null;
  onNavigate?: () => void;
}

function highlightTerm(excerpt: string, term: string) {
  if (!term) return excerpt;
  const idx = excerpt.toLowerCase().indexOf(term.toLowerCase());
  if (idx === -1) return excerpt;
  return (
    <>
      <span>{excerpt.slice(0, idx)}</span>
      <mark className="obsidian-highlight rounded-sm bg-yellow-300/45 px-0.5 text-foreground dark:bg-yellow-500/30">
        {excerpt.slice(idx, idx + term.length)}
      </mark>
      <span>{excerpt.slice(idx + term.length)}</span>
    </>
  );
}

/**
 * Right sidebar with Obsidian tabs: Outline, Local Graph, Backlinks (Linked + Unlinked), Outgoing, Tags,
 * plus the vault agent Chat when `/api/agent/engines` reports the feature enabled.
 */
export function RightSidebar({
  headings,
  backlinks,
  unlinkedMentions,
  outgoingLinks,
  tagTree,
  graph,
  tree,
  currentSlug,
  currentFilePath,
  onNavigate,
}: RightSidebarProps) {
  const vault = useVault();
  const mounted = useMounted();
  const rightPanelTab = useWorkspaceStore((s) => s.rightPanelTab);
  const setRightPanelTab = useWorkspaceStore((s) => s.setRightPanelTab);
  const storeFilePath = useWorkspaceStore(
    (s) => s.activeNoteContext.currentNote?.filePath
  );
  const { enabled: agentEnabled } = useAgentAvailability();
  const { isGitRepo } = useGitHistoryStatus(vault);
  const [activeHeadingId, setActiveHeadingId] = useState<string>("");

  const effectiveFilePath =
    currentFilePath !== undefined
      ? currentFilePath
      : currentSlug === undefined || currentSlug !== ""
        ? storeFilePath
        : undefined;

  // A persisted "chat" or "history" tab falls back to Outline when unavailable.
  const activeTab: RightPanelTab =
    !mounted ||
    (rightPanelTab === "chat" && !agentEnabled) ||
    (rightPanelTab === "history" && !isGitRepo)
      ? "outline"
      : rightPanelTab;
  const effectiveActiveId = headings.some((h) => h.id === activeHeadingId)
    ? activeHeadingId
    : (headings[0]?.id ?? "");

  useEffect(() => {
    if (headings.length === 0 || typeof IntersectionObserver === "undefined") {
      return;
    }

    const scrollRoot = document.getElementById("workspace-main-scroll");
    const headingElements = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => el !== null);

    if (headingElements.length === 0) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          setActiveHeadingId(visible[0].target.id);
        }
      },
      {
        root: scrollRoot,
        rootMargin: "0px 0px -75% 0px",
        threshold: 0,
      }
    );

    for (const el of headingElements) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings, currentSlug]);

  const tabItems = useMemo(
    () => [
      { value: "outline" as const, label: "Outline", icon: ListTree },
      { value: "graph" as const, label: "Local Graph", icon: GitFork },
      {
        value: "backlinks" as const,
        label: `Backlinks (${backlinks.length})`,
        icon: Link2,
      },
      {
        value: "outgoing" as const,
        label: `Outgoing (${outgoingLinks.length})`,
        icon: ArrowUpRight,
      },
      { value: "tags" as const, label: "Tags", icon: Tags },
      ...(isGitRepo
        ? [{ value: "history" as const, label: "File history", icon: History }]
        : []),
      ...(agentEnabled
        ? [{ value: "chat" as const, label: "Chat", icon: MessageSquare }]
        : []),
    ],
    [backlinks.length, outgoingLinks.length, isGitRepo, agentEnabled]
  );

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => setRightPanelTab(value as RightPanelTab)}
      className="flex h-full flex-col bg-sidebar text-sidebar-foreground"
    >
      <div className="flex h-11 shrink-0 items-center border-b border-sidebar-border px-2">
        <TabsList className="w-full">
          {tabItems.map((tab) => {
            const Icon = tab.icon;
            return (
              <Tooltip key={tab.value}>
                <TooltipTrigger
                  render={
                    <TabsTrigger
                      value={tab.value}
                      aria-label={tab.label}
                      className="px-1.5 text-xs"
                    >
                      <Icon className="size-3.5" />
                    </TabsTrigger>
                  }
                />
                <TooltipContent side="bottom">{tab.label}</TooltipContent>
              </Tooltip>
            );
          })}
        </TabsList>
      </div>

      <TabsContent value="outline" className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <nav aria-label="Note outline" className="space-y-0.5 p-2">
            {headings.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                No headings in this note
              </p>
            ) : (
              headings.map((heading) => (
                <a
                  key={heading.id}
                  href={`#${heading.id}`}
                  onClick={() => {
                    setActiveHeadingId(heading.id);
                    onNavigate?.();
                  }}
                  style={{
                    paddingLeft: `${Math.max(0, heading.level - 1) * 10 + 8}px`,
                  }}
                  className={cn(
                    "block truncate rounded-md py-1 pr-2 text-xs transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    effectiveActiveId === heading.id
                      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80",
                    heading.level === 1 && "font-semibold text-sidebar-foreground"
                  )}
                >
                  {heading.text}
                </a>
              ))
            )}
          </nav>
        </ScrollArea>
      </TabsContent>

      <TabsContent value="graph" className="min-h-0 flex-1 p-2">
        <div className="h-full min-h-[260px] w-full overflow-hidden rounded-lg border border-sidebar-border bg-background">
          <GraphView
            graph={graph}
            mode="local"
            currentSlug={currentSlug}
            onNodeClick={onNavigate}
          />
        </div>
      </TabsContent>

      <TabsContent value="backlinks" className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <div className="space-y-4 p-2">
            <Collapsible defaultOpen>
              <CollapsibleTrigger
                render={
                  <button
                    type="button"
                    className="mb-1.5 flex w-full items-center gap-1 px-1 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <ChevronRight className="size-3 transition-transform duration-150 [[data-open]>&]:rotate-90" />
                <span>Linked Mentions ({backlinks.length})</span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <BacklinksList backlinks={backlinks} onNavigate={onNavigate} />
              </CollapsibleContent>
            </Collapsible>

            <Collapsible defaultOpen={unlinkedMentions.length > 0}>
              <CollapsibleTrigger
                render={
                  <button
                    type="button"
                    className="mb-1.5 flex w-full items-center gap-1 px-1 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                  />
                }
              >
                <ChevronRight className="size-3 transition-transform duration-150 [[data-open]>&]:rotate-90" />
                <span>Unlinked Mentions ({unlinkedMentions.length})</span>
              </CollapsibleTrigger>
              <CollapsibleContent>
                {unlinkedMentions.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    No unlinked mentions
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {unlinkedMentions.map((item, idx) => (
                      <li key={`${item.sourceSlug}-${idx}`}>
                        <Link
                          href={noteHref(vault, item.sourceSlug)}
                          onClick={onNavigate}
                          className="block rounded-md border border-sidebar-border/60 bg-background/40 p-2 text-xs transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                        >
                          <div className="font-medium text-foreground">
                            {item.sourceTitle}
                          </div>
                          <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                            {highlightTerm(item.excerpt, item.matchedTerm)}
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CollapsibleContent>
            </Collapsible>
          </div>
        </ScrollArea>
      </TabsContent>

      <TabsContent value="outgoing" className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <div className="p-2">
            <OutgoingLinksList
              outgoingLinks={outgoingLinks}
              onNavigate={onNavigate}
            />
          </div>
        </ScrollArea>
      </TabsContent>

      <TabsContent value="tags" className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <div className="p-2">
            <TagPane tagTree={tagTree} onNavigate={onNavigate} />
          </div>
        </ScrollArea>
      </TabsContent>

      {isGitRepo && (
        <TabsContent value="history" className="min-h-0 flex-1">
          <FileHistorySidebar
            filePath={effectiveFilePath}
            onNavigate={onNavigate}
          />
        </TabsContent>
      )}

      {agentEnabled && (
        // Kept mounted so switching tabs does not abort an in-flight run.
        <TabsContent value="chat" keepMounted className="min-h-0 flex-1 data-hidden:hidden">
          <ChatPanel vault={vault} graph={graph} tree={tree} />
        </TabsContent>
      )}
    </Tabs>
  );
}
