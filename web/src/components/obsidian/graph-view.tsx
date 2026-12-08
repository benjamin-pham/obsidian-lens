"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import type { GraphData, GraphNode } from "@/lib/obsidian/types";
import { encodeNoteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), {
  ssr: false,
});

export interface GraphViewProps {
  graph: GraphData;
  currentSlug?: string;
  onNodeClick?: () => void;
}

/**
 * Interactive 2D force-directed graph of Obsidian vault notes.
 */
export function GraphView({ graph, currentSlug, onNodeClick }: GraphViewProps) {
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mounted = useMounted();
  const [dimensions, setDimensions] = useState({ width: 300, height: 300 });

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

  // Clone graph data so force-graph mutations don't mutate caller props
  const graphData = useMemo(
    () => ({
      nodes: graph.nodes.map((node) => ({ ...node })),
      links: graph.links.map((link) => ({ ...link })),
    }),
    [graph],
  );

  const isDark = mounted && resolvedTheme === "dark";
  const nodeColor = isDark ? "#a1a1aa" : "#52525b";
  const activeNodeColor = isDark ? "#818cf8" : "#4f46e5";
  const linkColor = isDark ? "rgba(161, 161, 170, 0.25)" : "rgba(82, 82, 91, 0.25)";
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

  if (graphData.nodes.length === 0) {
    return (
      <div
        ref={containerRef}
        className="flex h-full w-full items-center justify-center text-xs text-muted-foreground"
      >
        No graph nodes to display
      </div>
    );
  }

  return (
    <div ref={containerRef} className="h-full w-full overflow-hidden">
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

          if (globalScale >= 0.8 || isCurrent) {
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
    </div>
  );
}
