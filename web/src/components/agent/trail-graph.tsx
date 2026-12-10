"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { GraphEngine } from "@/components/obsidian/graph-engine";
import { useVault } from "@/components/obsidian/vault-context";
import type { TrailStep } from "@/lib/agent/ag-ui";
import { prepareGraphData } from "@/lib/obsidian/graph-filter";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
import type { GraphData } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import { useAgentStore } from "@/stores/agent-store";

function endpointId(endpoint: unknown): string {
  return typeof endpoint === "string"
    ? endpoint
    : String((endpoint as { id: string }).id);
}

/**
 * The trail nodes plus their 1-hop neighbors, and only the links among them.
 * Trail slugs that are not in `graph` are ignored.
 */
export function trailSubgraph(graph: GraphData, trail: TrailStep[]): GraphData {
  return subgraphForSlugs(graph, trail.map((s) => s.slug));
}

function subgraphForSlugs(graph: GraphData, slugs: string[]): GraphData {
  const idBySlug = new Map<string, string>();
  for (const node of graph.nodes) idBySlug.set(node.slug, node.id);

  const trailIds = new Set<string>();
  for (const slug of slugs) {
    const id = idBySlug.get(slug);
    if (id !== undefined) trailIds.add(id);
  }
  if (trailIds.size === 0) return { nodes: [], links: [] };

  const keep = new Set(trailIds);
  for (const link of graph.links) {
    const s = endpointId(link.source);
    const t = endpointId(link.target);
    if (trailIds.has(s)) keep.add(t);
    if (trailIds.has(t)) keep.add(s);
  }

  const nodes = graph.nodes.filter((n) => keep.has(n.id));
  const present = new Set(nodes.map((n) => n.id));
  const links = graph.links
    .map((l) => ({ source: endpointId(l.source), target: endpointId(l.target) }))
    .filter((l) => present.has(l.source) && present.has(l.target));
  return { nodes, links };
}

/** Number of trail notes the agent actually read (`read`, or `opened` which outranks it). */
export function countRead(trail: TrailStep[]): number {
  return trail.filter((s) => s.kind !== "visited").length;
}

const MINI_SETTINGS = createDefaultGraphSettings("global");

function MiniTrailGraph({ data, trail }: { data: GraphData; trail: TrailStep[] }) {
  const router = useRouter();
  const vault = useVault();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GraphEngine | null>(null);
  const isDarkRef = useRef(isDark);
  const navRef = useRef<(slug: string) => void>(() => {});

  useEffect(() => {
    isDarkRef.current = isDark;
    navRef.current = (slug) => router.push(noteHref(vault, slug));
  });

  const prepared = useMemo(
    () => prepareGraphData(data, MINI_SETTINGS, "global"),
    [data]
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const engine = new GraphEngine(host, MINI_SETTINGS, isDarkRef.current, {
      onClickNode: (node) => {
        if (node.kind !== "tag" && node.slug) navRef.current(node.slug);
      },
    });
    engineRef.current = engine;
    void engine.init().catch(() => {});

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        const rect = host.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) engine.resize(rect.width, rect.height);
      });
      observer.observe(host);
    }
    return () => {
      observer?.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  const nodeCount = prepared.nodes.length;
  useEffect(() => {
    engineRef.current?.setData(prepared);
  }, [prepared]);

  // Refit when the subgraph grows/shrinks, not on every trail-kind upgrade.
  useEffect(() => {
    engineRef.current?.zoomToFit(300);
  }, [nodeCount]);

  useEffect(() => {
    engineRef.current?.setTrail(trail);
  }, [trail, prepared]);

  useEffect(() => {
    engineRef.current?.setTheme(isDark);
  }, [isDark]);

  return (
    <div
      ref={hostRef}
      data-testid="trail-mini-graph"
      className="h-44 w-full overflow-hidden rounded-md border border-sidebar-border bg-background"
    />
  );
}

export interface TrailGraphProps {
  /** Vault graph; without it only the header is shown. */
  graph?: GraphData;
}

/** Collapsible `Đường đi (N note · M đã đọc)` block with the agent trail mini-graph. */
export function TrailGraph({ graph }: TrailGraphProps) {
  const trail = useAgentStore((s) => s.trail);
  const mounted = useMounted();
  const [open, setOpen] = useState(true);

  // Keyed on the slug list so a kind upgrade (visited -> read) only restyles
  // the mini-graph instead of feeding it new data.
  const slugKey = trail.map((s) => s.slug).join("\u0000");
  const data = useMemo(
    () =>
      graph ? subgraphForSlugs(graph, slugKey ? slugKey.split("\u0000") : []) : null,
    [graph, slugKey]
  );

  if (trail.length === 0) return null;

  const header = `Đường đi (${trail.length} note · ${countRead(trail)} đã đọc)`;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="shrink-0 border-b border-sidebar-border px-2 py-1"
    >
      <CollapsibleTrigger className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
        <ChevronRight
          className={`size-3 transition-transform ${open ? "rotate-90" : ""}`}
        />
        <span>{header}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1">
        {mounted && data && data.nodes.length > 0 && (
          <MiniTrailGraph data={data} trail={trail} />
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
