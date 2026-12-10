"use client";

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GraphEngine } from "@/components/obsidian/graph-engine";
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

function MiniTrailGraph({
  data,
  trail,
  onOpenNote,
}: {
  data: GraphData;
  trail: TrailStep[];
  onOpenNote: (slug: string) => void;
}) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GraphEngine | null>(null);
  const isDarkRef = useRef(isDark);
  const navRef = useRef<(slug: string) => void>(() => {});

  useEffect(() => {
    isDarkRef.current = isDark;
    navRef.current = onOpenNote;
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
      className="h-full min-h-0 w-full overflow-hidden rounded-md border border-sidebar-border bg-background"
    />
  );
}

export interface TrailGraphDialogProps {
  vault: string;
  /** Vault graph; without it only the header is shown. */
  graph?: GraphData;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Element the dialog is confined to (the chat panel root). */
  container: HTMLElement | null;
}

/**
 * `Trail (N notes · M read)` dialog with the agent trail graph, confined to
 * `container` (absolute, non-modal: the rest of the app stays usable). Clicking a
 * node opens that note and closes the dialog.
 */
export function TrailGraphDialog({ vault, graph, open, onOpenChange, container }: TrailGraphDialogProps) {
  const router = useRouter();
  const trail = useAgentStore((s) => s.trail);
  const mounted = useMounted();

  // Keyed on the slug list so a kind upgrade (visited -> read) only restyles
  // the graph instead of feeding it new data.
  const slugKey = trail.map((s) => s.slug).join("\u0000");
  const data = useMemo(
    () =>
      graph ? subgraphForSlugs(graph, slugKey ? slugKey.split("\u0000") : []) : null,
    [graph, slugKey]
  );

  if (!container) return null;
  const header = `Trail (${trail.length} ${trail.length === 1 ? "note" : "notes"} · ${countRead(trail)} read)`;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogPrimitive.Portal container={container}>
        <DialogPrimitive.Backdrop
          className="absolute inset-0 z-40 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
          onClick={() => onOpenChange(false)}
        />
        <DialogPrimitive.Popup className="absolute inset-2 z-50 flex flex-col gap-1.5 rounded-lg bg-popover p-2 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
          <div className="flex shrink-0 items-center justify-between gap-2 pl-1">
            <DialogPrimitive.Title className="text-xs font-medium text-muted-foreground">
              {header}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close
              render={<Button type="button" variant="ghost" size="icon-xs" aria-label="Close" />}
            >
              <XIcon />
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0 flex-1">
            {mounted && data && data.nodes.length > 0 && (
              <MiniTrailGraph
                data={data}
                trail={trail}
                onOpenNote={(slug) => {
                  router.push(noteHref(vault, slug));
                  onOpenChange(false);
                }}
              />
            )}
          </div>
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
