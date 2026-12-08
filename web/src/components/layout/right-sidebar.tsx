"use client";

import { useEffect, useMemo, useState } from "react";
import { GitFork, Link2, ListTree } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BacklinksList } from "@/components/obsidian/backlinks-list";
import { GraphView } from "@/components/obsidian/graph-view";
import type {
  BacklinkItem,
  GraphData,
  HeadingItem,
} from "@/lib/obsidian/types";
import {
  useWorkspaceStore,
  type RightPanelTab,
} from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";
import { cn } from "cn";

export interface RightSidebarProps {
  headings: HeadingItem[];
  backlinks: BacklinkItem[];
  graph: GraphData;
  currentSlug?: string;
  onNavigate?: () => void;
}

function getLocalGraph(graph: GraphData, currentSlug?: string): GraphData {
  if (!currentSlug) return graph;

  const connectedIds = new Set<string>([currentSlug]);
  const localLinks = graph.links.filter((link) => {
    const sourceId =
      typeof link.source === "string"
        ? link.source
        : (link.source as { id: string }).id;
    const targetId =
      typeof link.target === "string"
        ? link.target
        : (link.target as { id: string }).id;

    if (sourceId === currentSlug || targetId === currentSlug) {
      connectedIds.add(sourceId);
      connectedIds.add(targetId);
      return true;
    }
    return false;
  });

  const localNodes = graph.nodes.filter((node) => connectedIds.has(node.id));
  return { nodes: localNodes, links: localLinks };
}

/**
 * Right sidebar with Outline, Local Graph, and Backlinks tabs synced to Zustand store.
 */
export function RightSidebar({
  headings,
  backlinks,
  graph,
  currentSlug,
  onNavigate,
}: RightSidebarProps) {
  const mounted = useMounted();
  const rightPanelTab = useWorkspaceStore((s) => s.rightPanelTab);
  const setRightPanelTab = useWorkspaceStore((s) => s.setRightPanelTab);

  const [activeHeadingId, setActiveHeadingId] = useState<string>("");

  const activeTab: RightPanelTab = mounted ? rightPanelTab : "outline";
  const localGraph = useMemo(
    () => getLocalGraph(graph, currentSlug),
    [graph, currentSlug],
  );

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
          .sort(
            (a, b) =>
              a.boundingClientRect.top - b.boundingClientRect.top
          );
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

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => setRightPanelTab(value as RightPanelTab)}
      className="flex h-full flex-col bg-sidebar text-sidebar-foreground"
    >
      <div className="border-b border-sidebar-border px-2 py-1.5">
        <TabsList className="w-full">
          <TabsTrigger value="outline" className="text-xs">
            <ListTree className="size-3.5" />
            <span>Outline</span>
          </TabsTrigger>
          <TabsTrigger value="graph" className="text-xs">
            <GitFork className="size-3.5" />
            <span>Graph</span>
          </TabsTrigger>
          <TabsTrigger value="backlinks" className="text-xs">
            <Link2 className="size-3.5" />
            <span>Links ({backlinks.length})</span>
          </TabsTrigger>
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
                    heading.level === 1 && "font-semibold text-sidebar-foreground",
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
            graph={localGraph}
            currentSlug={currentSlug}
            onNodeClick={onNavigate}
          />
        </div>
      </TabsContent>

      <TabsContent value="backlinks" className="min-h-0 flex-1">
        <ScrollArea className="h-full">
          <div className="p-2">
            <BacklinksList backlinks={backlinks} onNavigate={onNavigate} />
          </div>
        </ScrollArea>
      </TabsContent>
    </Tabs>
  );
}
