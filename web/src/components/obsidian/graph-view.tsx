"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  filterGraphData,
  getLocalGraphWithDepth,
} from "@/lib/obsidian/graph-filter";
import type { GraphData, GraphNode } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import { cn } from "cn";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), {
  ssr: false,
});

export interface GraphViewProps {
  graph: GraphData;
  mode?: "global" | "local";
  currentSlug?: string;
  onNodeClick?: () => void;
}

/**
 * Interactive 2D force-directed graph of Obsidian vault notes with filter and depth controls.
 */
export function GraphView({
  graph,
  mode = "global",
  currentSlug,
  onNodeClick,
}: GraphViewProps) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const [dimensions, setDimensions] = useState({ width: 300, height: 300 });

  const [controlsOpen, setControlsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showOrphans, setShowOrphans] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  const [depth, setDepth] = useState<1 | 2 | 3>(1);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setDimensions({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Apply local BFS depth + filter, then clone so force-graph mutations don't mutate caller props
  const graphData = useMemo(() => {
    const base =
      mode === "local"
        ? getLocalGraphWithDepth(graph, currentSlug, depth)
        : graph;
    const filtered = filterGraphData(
      base,
      { searchQuery, showOrphans },
      mode === "local" ? currentSlug : undefined
    );
    return {
      nodes: filtered.nodes.map((node) => ({ ...node })),
      links: filtered.links.map((link) => ({ ...link })),
    };
  }, [graph, mode, currentSlug, depth, searchQuery, showOrphans]);

  const isDark = mounted && resolvedTheme === "dark";
  const nodeColor = isDark ? "#a1a1aa" : "#52525b";
  const activeNodeColor = isDark ? "#818cf8" : "#4f46e5";
  const linkColor = isDark
    ? "rgba(161, 161, 170, 0.25)"
    : "rgba(82, 82, 91, 0.25)";
  const labelColor = isDark ? "#e4e4e7" : "#18181b";

  if (!mounted) {
    return (
      <div
        ref={containerRef}
        className="flex h-full w-full items-center justify-center text-xs text-muted-foreground"
      >
        Loading graph...
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      <div className="absolute top-2 right-2 z-10 flex flex-col items-end gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          onClick={() => setControlsOpen((o) => !o)}
          aria-label="Graph settings"
          aria-expanded={controlsOpen}
          className="bg-background/90 backdrop-blur"
        >
          <SlidersHorizontal className="size-3.5" />
        </Button>

        {controlsOpen && (
          <div className="w-56 rounded-lg border border-border bg-popover/95 p-3 text-xs text-popover-foreground shadow-md backdrop-blur">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-semibold">Graph Filters</span>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setShowOrphans(true);
                  setShowLabels(false);
                  setDepth(1);
                }}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <RotateCcw className="size-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="space-y-2.5">
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by text or #tag..."
                aria-label="Filter graph nodes"
                className="h-7 text-xs"
              />

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={showOrphans}
                  onChange={(e) => setShowOrphans(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                <span>Show orphans</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={showLabels}
                  onChange={(e) => setShowLabels(e.target.checked)}
                  className="size-3.5 accent-primary"
                />
                <span>Always show labels</span>
              </label>

              {mode === "local" && (
                <div className="space-y-1">
                  <span className="text-[11px] text-muted-foreground">
                    Depth: {depth}
                  </span>
                  <div className="flex gap-1">
                    {([1, 2, 3] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDepth(d)}
                        className={cn(
                          "flex-1 rounded border border-border py-0.5 text-xs transition-colors",
                          depth === d
                            ? "bg-primary text-primary-foreground"
                            : "bg-background hover:bg-accent"
                        )}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {graphData.nodes.length === 0 ? (
        <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
          No graph nodes to display
        </div>
      ) : (
        <ForceGraph2D
          width={dimensions.width}
          height={dimensions.height}
          graphData={graphData}
          backgroundColor="rgba(0,0,0,0)"
          nodeLabel={(node) => (node as GraphNode).title || (node as GraphNode).name}
          nodeRelSize={5}
          linkColor={() => linkColor}
          linkWidth={1}
          nodeCanvasObject={(node, ctx, globalScale) => {
            const typedNode = node as GraphNode & { x?: number; y?: number };
            const x = typedNode.x ?? 0;
            const y = typedNode.y ?? 0;
            const isCurrent = currentSlug === typedNode.slug;
            const radius = isCurrent ? 5.5 : 4;

            ctx.beginPath();
            ctx.arc(x, y, radius, 0, 2 * Math.PI, false);
            ctx.fillStyle = isCurrent ? activeNodeColor : nodeColor;
            ctx.fill();

            if (showLabels || globalScale >= 0.8 || isCurrent) {
              const label = typedNode.title || typedNode.name;
              const fontSize = Math.max(10 / globalScale, 3);
              ctx.font = `${isCurrent ? "600 " : ""}${fontSize}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "top";
              ctx.fillStyle = labelColor;
              ctx.fillText(label, x, y + radius + 2);
            }
          }}
          onNodeClick={(node) => {
            const typedNode = node as GraphNode;
            if (typedNode.slug) {
              onNodeClick?.();
              router.push(encodeNoteHref(typedNode.slug));
            }
          }}
        />
      )}
    </div>
  );
}
