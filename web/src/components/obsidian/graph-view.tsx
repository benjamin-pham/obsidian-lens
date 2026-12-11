"use client";

import { useVault } from "@/components/obsidian/vault-context";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import {
  Maximize2,
  RotateCcw,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { GraphEngine } from "@/components/obsidian/graph-engine";
import { GraphNodePreview } from "@/components/obsidian/graph-node-preview";
import { GraphSettingsPanel } from "@/components/obsidian/graph-settings-panel";
import {
  prepareGraphData,
  type PreparedGraphNode,
} from "@/lib/obsidian/graph-filter";
import type { GraphMode } from "@/lib/obsidian/graph-settings";
import type { GraphData } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";
import { useMounted } from "@/lib/use-mounted";
import { useAgentStore } from "@/stores/agent-store";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface GraphViewProps {
  graph: GraphData;
  mode?: GraphMode;
  currentSlug?: string;
  onNodeClick?: () => void;
}

const PREVIEW_DELAY_MS = 250;

/**
 * Interactive WebGL Obsidian-style Graph View (PixiJS + d3-force + d3-zoom)
 * with Obsidian query filters, color groups, physics controls, and Ctrl+Hover preview.
 */
export function GraphView({
  graph,
  mode = "global",
  currentSlug,
  onNodeClick,
}: GraphViewProps) {
  const vault = useVault();
  const router = useRouter();
  const { resolvedTheme } = useTheme();
  const mounted = useMounted();

  const settings = useWorkspaceStore((s) =>
    mode === "global" ? s.globalGraphSettings : s.localGraphSettings
  );
  const updateGraphSettings = useWorkspaceStore((s) => s.updateGraphSettings);
  const resetGraphSettings = useWorkspaceStore((s) => s.resetGraphSettings);
  const setGlobalGraphActive = useWorkspaceStore((s) => s.setGlobalGraphActive);
  const openSearchWithQuery = useWorkspaceStore((s) => s.openSearchWithQuery);

  const canvasHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GraphEngine | null>(null);
  const settingsRef = useRef(settings);
  // Agent trail overlay; empty (feature off / "New") restores normal rendering.
  const agentTrail = useAgentStore((s) => s.trail);

  const [controlsOpen, setControlsOpen] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [portalContainer, setPortalContainer] = useState<Element | null>(null);

  // Ctrl/Cmd + Hover preview state
  const [ctrlPressed, setCtrlPressed] = useState(false);
  const ctrlPressedRef = useRef(false);
  const [hoveredTarget, setHoveredTarget] = useState<{
    slug: string;
    anchor: { x: number; y: number };
  } | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    slug: string;
    anchor: { x: number; y: number };
  } | null>(null);
  const insidePopoverRef = useRef(false);
  const previewTimerRef = useRef<number | null>(null);

  const isDark = mounted && resolvedTheme === "dark";
  const isDarkRef = useRef(isDark);

  const preparedData = useMemo(
    () => prepareGraphData(graph, settings, mode, currentSlug),
    [graph, settings, mode, currentSlug]
  );

  const clearPreviewTimer = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  }, []);

  const handleClickNode = useCallback(
    (node: PreparedGraphNode) => {
      if (node.kind === "tag") {
        const tagName = node.tags[0] ?? node.title.replace(/^#/, "");
        openSearchWithQuery(`tag:${tagName}`);
        onNodeClick?.();
        return;
      }

      if (!node.slug) return;

      setGlobalGraphActive(false);
      onNodeClick?.();
      router.push(noteHref(vault, node.slug));
    },
    [onNodeClick, openSearchWithQuery, router, setGlobalGraphActive, vault]
  );

  const handleHoverNode = useCallback(
    (
      node: PreparedGraphNode | null,
      screenPos: { x: number; y: number } | null
    ) => {
      if (!node || node.kind !== "note" || !node.slug || !screenPos) {
        setHoveredTarget(null);
        clearPreviewTimer();
        if (!insidePopoverRef.current) {
          setPreviewTarget(null);
        }
        return;
      }

      const nextTarget = { slug: node.slug, anchor: screenPos };
      setHoveredTarget(nextTarget);

      if (ctrlPressedRef.current) {
        clearPreviewTimer();
        previewTimerRef.current = window.setTimeout(() => {
          setPreviewTarget(nextTarget);
        }, PREVIEW_DELAY_MS);
      }
    },
    [clearPreviewTimer]
  );

  const handleClickNodeRef = useRef(handleClickNode);
  const handleHoverNodeRef = useRef(handleHoverNode);

  // Keep the "latest value" refs current outside render. Layout effects run
  // before the passive effects below, so the engine mount sees fresh values.
  useLayoutEffect(() => {
    settingsRef.current = settings;
    isDarkRef.current = isDark;
    handleClickNodeRef.current = handleClickNode;
    handleHoverNodeRef.current = handleHoverNode;
  });

  // Track Ctrl/Cmd key state for hover preview
  useEffect(() => {
    if (!mounted) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") {
        ctrlPressedRef.current = true;
        setCtrlPressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") {
        ctrlPressedRef.current = false;
        setCtrlPressed(false);
        clearPreviewTimer();
        if (!insidePopoverRef.current) {
          setPreviewTarget(null);
        }
      }
    };
    const onBlur = () => {
      ctrlPressedRef.current = false;
      setCtrlPressed(false);
      clearPreviewTimer();
      setPreviewTarget(null);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [clearPreviewTimer, mounted]);

  // Trigger preview if Ctrl/Cmd is pressed while already hovering a note node
  useEffect(() => {
    if (ctrlPressed && hoveredTarget) {
      clearPreviewTimer();
      previewTimerRef.current = window.setTimeout(() => {
        setPreviewTarget(hoveredTarget);
      }, PREVIEW_DELAY_MS);
    }
  }, [clearPreviewTimer, ctrlPressed, hoveredTarget]);

  // Mount & lifecycle of WebGL GraphEngine
  useEffect(() => {
    if (!mounted) return;
    const host = canvasHostRef.current;
    if (!host) return;
    setPortalContainer(host.closest('[data-slot="dialog-content"]'));

    const engine = new GraphEngine(
      host,
      settingsRef.current,
      isDarkRef.current,
      {
        onClickNode: (node) => handleClickNodeRef.current(node),
        onContextMenuNode: (node, x, y) =>
          usePathMenuStore.getState().openPathMenu(
            { preventDefault() {}, clientX: x, clientY: y },
            { kind: "slug", slug: node.slug }
          ),
        onHoverNode: (node, pos) => handleHoverNodeRef.current(node, pos),
        onAnimateStateChange: (next) => setAnimating(next),
        onContextLost: () => setContextLost(true),
      }
    );
    engineRef.current = engine;
    void engine.init();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        const rect = host.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          engine.resize(rect.width, rect.height);
        }
      });
      observer.observe(host);
    }

    return () => {
      clearPreviewTimer();
      observer?.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, [clearPreviewTimer, mounted, reloadNonce]);

  // Sync data & settings into engine without recreating WebGL context.
  // `reloadNonce` re-feeds data to the engine recreated after a lost WebGL context.
  useEffect(() => {
    engineRef.current?.setData(preparedData, currentSlug);
  }, [preparedData, currentSlug, reloadNonce]);

  useEffect(() => {
    engineRef.current?.setTrail(agentTrail.length > 0 ? agentTrail : null);
  }, [agentTrail, mounted, reloadNonce]);

  useEffect(() => {
    engineRef.current?.setDisplay(settings.display);
  }, [settings.display]);

  useEffect(() => {
    engineRef.current?.setForces(settings.forces);
  }, [settings.forces]);

  useEffect(() => {
    engineRef.current?.setTheme(isDark);
  }, [isDark]);

  if (!mounted) {
    return (
      <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
        Loading graph...
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <div ref={canvasHostRef} className="h-full w-full" />

      {/* Top-right floating controls */}
      <div className="absolute top-2 right-2 z-10 flex flex-col items-end gap-1.5">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-background/90 p-0.5 shadow-sm backdrop-blur">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => engineRef.current?.zoomBy(1.25)}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => engineRef.current?.zoomBy(0.8)}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => engineRef.current?.zoomToFit(300)}
            aria-label="Zoom to fit"
            title="Zoom to fit"
          >
            <Maximize2 className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant={controlsOpen ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => setControlsOpen((o) => !o)}
            aria-label="Graph settings"
            aria-expanded={controlsOpen}
            title="Graph settings"
          >
            <SlidersHorizontal className="size-3.5" />
          </Button>
        </div>

        {controlsOpen && (
          <GraphSettingsPanel
            mode={mode}
            settings={settings}
            animating={animating}
            onChange={(updater) => updateGraphSettings(mode, updater)}
            onReset={() => resetGraphSettings(mode)}
            onToggleAnimate={() => engineRef.current?.toggleAnimate()}
            onClose={() => setControlsOpen(false)}
          />
        )}
      </div>

      {/* Empty filter state */}
      {preparedData.nodes.length === 0 && !contextLost && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/60 p-4 text-center">
          <p className="text-xs text-muted-foreground">
            No graph nodes match your filters
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => resetGraphSettings(mode)}
            className="h-7 text-xs"
          >
            <RotateCcw className="mr-1 size-3" />
            <span>Reset filters</span>
          </Button>
        </div>
      )}

      {/* WebGL context lost state */}
      {contextLost && (
        <div className="pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/90 p-4 text-center">
          <p className="text-xs text-muted-foreground">
            Graph WebGL context was lost.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setContextLost(false);
              setReloadNonce((n) => n + 1);
            }}
            className="h-7 text-xs"
          >
            Reload graph
          </Button>
        </div>
      )}

      {/* Ctrl/Cmd + Hover page preview */}
      {previewTarget && (
        <GraphNodePreview
          slug={previewTarget.slug}
          anchor={previewTarget.anchor}
          portalContainer={portalContainer}
          onPointerEnterPopover={() => {
            insidePopoverRef.current = true;
          }}
          onPointerLeavePopover={() => {
            insidePopoverRef.current = false;
            setPreviewTarget(null);
          }}
          onNavigate={(slug) => {
            setPreviewTarget(null);
            setGlobalGraphActive(false);
            onNodeClick?.();
            router.push(noteHref(vault, slug));
          }}
          onClose={() => {
            insidePopoverRef.current = false;
            setPreviewTarget(null);
          }}
        />
      )}
    </div>
  );
}
