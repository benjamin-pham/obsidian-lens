"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText, Maximize2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  computeEdgeGeometry,
  computeFitTransform,
  resolveCanvasColor,
} from "@/lib/obsidian/canvas-geometry";
import type {
  ObsidianCanvas,
  ParsedCanvas,
  ResolvedCanvasEdge,
  ResolvedCanvasNode,
} from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";

export interface CanvasViewerProps {
  canvas: ObsidianCanvas;
  parsed: ParsedCanvas;
}

const UNAVAILABLE_NOTE_TEXT = "Ghi chú không khả dụng";
const MIN_SCALE = 0.15;
const MAX_SCALE = 2.5;

function clampScale(scale: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number(scale.toFixed(2))));
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * Interactive HTML + SVG Obsidian Canvas (`.canvas`) viewer with Pan, Zoom, and Fit-to-view.
 */
export function CanvasViewer({ canvas, parsed }: CanvasViewerProps) {
  const vault = useVault();
  const viewportRef = useRef<HTMLDivElement>(null);
  const didInitialFitRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origTx: number;
    origTy: number;
  }>({ active: false, startX: 0, startY: 0, origTx: 0, origTy: 0 });

  const [transform, setTransform] = useState(() =>
    computeFitTransform(parsed.bounds, 1000, 700)
  );

  const fitToView = useCallback(() => {
    const el = viewportRef.current;
    const width = el?.clientWidth || 1000;
    const height = el?.clientHeight || 700;
    setTransform(computeFitTransform(parsed.bounds, width, height));
  }, [parsed.bounds]);

  useEffect(() => {
    didInitialFitRef.current = false;
  }, [canvas.slug]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      if (didInitialFitRef.current) return;
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        didInitialFitRef.current = true;
        setTransform(computeFitTransform(parsed.bounds, rect.width, rect.height));
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, [parsed.bounds]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, ResolvedCanvasNode>();
    for (const node of parsed.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [parsed.nodes]);

  const resolvedEdges = useMemo(
    () =>
      parsed.edges
        .map((edge) => ({
          edge,
          geom: computeEdgeGeometry(edge, nodeMap),
          colorStyle: resolveCanvasColor(edge.color),
        }))
        .filter(
          (
            item
          ): item is {
            edge: ResolvedCanvasEdge;
            geom: NonNullable<ReturnType<typeof computeEdgeGeometry>>;
            colorStyle: ReturnType<typeof resolveCanvasColor>;
          } => item.geom !== null
        ),
    [parsed.edges, nodeMap]
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest("a, button, input, video, audio, iframe, [data-canvas-card]")
    ) {
      return;
    }

    dragRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      origTx: transform.tx,
      origTy: transform.ty,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = event.clientX - dragRef.current.startX;
    const dy = event.clientY - dragRef.current.startY;
    setTransform((prev) => ({
      ...prev,
      tx: dragRef.current.origTx + dx,
      ty: dragRef.current.origTy + dy,
    }));
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const handleWheel = (event: WheelEvent) => {
    if (event.deltaY === 0) return;

    const target = event.target as HTMLElement | null;
    const scrollable = target?.closest<HTMLElement>('[data-canvas-scrollable="true"]');
    if (
      scrollable &&
      !event.ctrlKey &&
      !event.metaKey &&
      scrollable.scrollHeight > scrollable.clientHeight
    ) {
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
    }

    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;

    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.1 : 0.9;

    setTransform((prev) => {
      const nextScale = clampScale(prev.scale * factor);
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        tx: pointerX - (pointerX - prev.tx) * ratio,
        ty: pointerY - (pointerY - prev.ty) * ratio,
      };
    });
  };

  const adjustZoom = (delta: number) => {
    const el = viewportRef.current;
    const cx = (el?.clientWidth ?? 1000) / 2;
    const cy = (el?.clientHeight ?? 700) / 2;
    setTransform((prev) => {
      const nextScale = clampScale(prev.scale + delta);
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        tx: cx - (cx - prev.tx) * ratio,
        ty: cy - (cy - prev.ty) * ratio,
      };
    });
  };

  const resetZoom100 = () => {
    const el = viewportRef.current;
    const cx = (el?.clientWidth ?? 1000) / 2;
    const cy = (el?.clientHeight ?? 700) / 2;
    setTransform((prev) => {
      const ratio = 1 / prev.scale;
      return {
        scale: 1,
        tx: cx - (cx - prev.tx) * ratio,
        ty: cy - (cy - prev.ty) * ratio,
      };
    });
  };

  // React's onWheel is passive, so preventDefault() there cannot stop browser page zoom
  // (Ctrl/Cmd+wheel, trackpad pinch). Attach a native non-passive listener instead.
  const onNativeWheel = useEffectEvent(handleWheel);
  const hasViewport = !parsed.invalidJson && parsed.nodes.length > 0;
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const listener = (event: WheelEvent) => onNativeWheel(event);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, [hasViewport]);

  if (parsed.invalidJson) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <h1 className="text-lg font-semibold text-foreground">{canvas.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Invalid .canvas JSON file. Unable to render canvas.
          </p>
        </div>
      </div>
    );
  }

  if (parsed.nodes.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center">
        <div>
          <h1 className="text-lg font-semibold text-foreground">{canvas.title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            This canvas is empty.
          </p>
        </div>
      </div>
    );
  }

  const gridSize = Math.max(12, 24 * transform.scale);

  return (
    <div
      ref={viewportRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        backgroundImage:
          "radial-gradient(circle, color-mix(in oklch, var(--color-foreground) 14%, transparent) 1px, transparent 1px)",
        backgroundSize: `${gridSize}px ${gridSize}px`,
        backgroundPosition: `${transform.tx}px ${transform.ty}px`,
      }}
      className="relative h-full w-full touch-none cursor-grab overflow-hidden bg-background active:cursor-grabbing"
    >
      <div
        style={{
          transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
          transformOrigin: "0 0",
        }}
        className="pointer-events-none absolute top-0 left-0"
      >
        {/* Group nodes (background layer) */}
        {parsed.nodes
          .filter((n) => n.type === "group")
          .map((node) => {
            const colorStyle = resolveCanvasColor(node.color);
            return (
              <div
                key={node.id}
                style={{
                  left: node.x,
                  top: node.y,
                  width: node.width,
                  height: node.height,
                  borderColor: colorStyle?.border,
                  backgroundColor: colorStyle?.background,
                  ...(node.background
                    ? {
                        backgroundImage: `url("${node.background}")`,
                        backgroundSize:
                          node.backgroundStyle === "repeat"
                            ? "auto"
                            : node.backgroundStyle === "ratio"
                              ? "contain"
                              : "cover",
                        backgroundRepeat:
                          node.backgroundStyle === "repeat"
                            ? "repeat"
                            : "no-repeat",
                        backgroundPosition: "center",
                      }
                    : {}),
                }}
                className="pointer-events-auto absolute z-0 rounded-xl border-2 border-border/80 bg-muted/20"
              >
                {node.label && (
                  <div className="absolute -top-7 left-1 rounded bg-background/90 px-2 py-0.5 text-sm font-semibold text-foreground shadow-xs">
                    {node.label}
                  </div>
                )}
              </div>
            );
          })}

        {/* SVG Edges layer */}
        <svg
          width="1"
          height="1"
          className="pointer-events-none absolute top-0 left-0 z-10 overflow-visible"
        >
          <defs>
            {resolvedEdges.map(({ colorStyle }, idx) => {
              const stroke = colorStyle?.stroke ?? "currentColor";
              return (
                <marker
                  key={`marker-${idx}`}
                  id={`canvas-arrow-${idx}`}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1 L 10 5 L 0 9 z" fill={stroke} />
                </marker>
              );
            })}
          </defs>

          {resolvedEdges.map(({ edge, geom, colorStyle }, idx) => {
            const stroke = colorStyle?.stroke ?? "currentColor";
            return (
              <path
                key={edge.id}
                d={geom.path}
                fill="none"
                stroke={stroke}
                strokeWidth={2}
                className={!colorStyle ? "text-muted-foreground/70" : undefined}
                markerEnd={
                  edge.toEnd === "arrow"
                    ? `url(#canvas-arrow-${idx})`
                    : undefined
                }
                markerStart={
                  edge.fromEnd === "arrow"
                    ? `url(#canvas-arrow-${idx})`
                    : undefined
                }
              />
            );
          })}
        </svg>

        {/* Edge Labels */}
        {resolvedEdges.map(({ edge, geom }) =>
          edge.label ? (
            <div
              key={`label-${edge.id}`}
              style={{
                left: geom.midX,
                top: geom.midY,
                transform: "translate(-50%, -50%)",
              }}
              className="pointer-events-none absolute z-15 rounded border border-border bg-background/95 px-2 py-0.5 text-xs font-medium text-foreground shadow-xs"
            >
              {edge.label}
            </div>
          ) : null
        )}

        {/* Foreground cards (text, file, link) */}
        {parsed.nodes
          .filter((n) => n.type !== "group")
          .map((node) => {
            const colorStyle = resolveCanvasColor(node.color);
            return (
              <div
                key={node.id}
                data-canvas-card="true"
                style={{
                  left: node.x,
                  top: node.y,
                  width: node.width,
                  height: node.height,
                  borderColor: colorStyle?.border,
                  backgroundColor: colorStyle?.background,
                }}
                className="pointer-events-auto absolute z-20 flex flex-col overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-sm"
              >
                {node.type === "text" && (
                  <div
                    data-canvas-scrollable="true"
                    className="obsidian-prose vault-content min-h-0 flex-1 overflow-y-auto p-3 text-sm"
                    dangerouslySetInnerHTML={{ __html: node.html ?? "" }}
                  />
                )}

                {node.type === "file" && (
                  <>
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1.5 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                        <FileText className="size-3.5 shrink-0 opacity-70" />
                        {node.noteSlug ? (
                          <Link
                            href={noteHref(vault, node.noteSlug)}
                            className="truncate hover:underline"
                          >
                            {node.noteTitle ?? node.filePath}
                          </Link>
                        ) : (
                          <span className="truncate">
                            {node.filePath ?? UNAVAILABLE_NOTE_TEXT}
                          </span>
                        )}
                      </span>
                      {node.assetUrl && (
                        <a
                          href={node.assetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${node.filePath}`}
                          className="shrink-0 text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                    <div
                      data-canvas-scrollable="true"
                      className="min-h-0 flex-1 overflow-y-auto p-3"
                    >
                      {node.fileKind === "note" && node.noteSlug && node.html && (
                        <div
                          className="obsidian-prose vault-content text-sm"
                          dangerouslySetInnerHTML={{ __html: node.html }}
                        />
                      )}
                      {node.fileKind === "note" && node.noteSlug && !node.html && (
                        <p className="text-xs italic text-muted-foreground">
                          Empty note
                        </p>
                      )}
                      {node.fileKind === "image" && node.assetUrl && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={node.assetUrl}
                          alt={node.filePath ?? "Canvas image"}
                          className="h-full w-full rounded object-contain"
                        />
                      )}
                      {node.fileKind === "pdf" && node.assetUrl && (
                        <iframe
                          src={node.assetUrl}
                          title={node.filePath ?? "PDF"}
                          className="h-full w-full border-0"
                        />
                      )}
                      {node.fileKind === "video" && node.assetUrl && (
                        <video
                          controls
                          preload="metadata"
                          src={node.assetUrl}
                          className="w-full rounded"
                        />
                      )}
                      {node.fileKind === "audio" && node.assetUrl && (
                        <audio
                          controls
                          preload="metadata"
                          src={node.assetUrl}
                          className="w-full"
                        />
                      )}
                      {node.fileKind === "other" && node.assetUrl && (
                        <a
                          href={node.assetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-primary underline underline-offset-2"
                        >
                          <ExternalLink className="size-3.5 shrink-0" />
                          <span>{node.filePath ?? "Open file"}</span>
                        </a>
                      )}
                      {((node.fileKind === "note" && !node.noteSlug) ||
                        (node.fileKind !== "note" && !node.assetUrl)) && (
                        <p className="text-xs italic text-muted-foreground">
                          {UNAVAILABLE_NOTE_TEXT}
                        </p>
                      )}
                    </div>
                  </>
                )}

                {node.type === "link" && (
                  <div className="flex h-full flex-col justify-between p-3 text-xs">
                    <div className="font-semibold text-foreground">
                      {node.url ? getHostname(node.url) : "Invalid link"}
                    </div>
                    {node.url ? (
                      <a
                        href={node.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 truncate text-primary underline underline-offset-2"
                      >
                        <ExternalLink className="size-3 shrink-0" />
                        <span className="truncate">{node.url}</span>
                      </a>
                    ) : (
                      <span className="italic text-muted-foreground">
                        Unsupported URL scheme
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
      </div>

      {/* Bottom-right Zoom & Fit Toolbar */}
      <div className="absolute right-3 bottom-3 z-30 flex items-center gap-1 rounded-lg border border-border bg-background/90 p-1 shadow-md backdrop-blur">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => adjustZoom(-0.2)}
          aria-label="Zoom out"
        >
          <Minus className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={resetZoom100}
          aria-label="Reset zoom"
          className="h-7 px-2 text-xs tabular-nums"
        >
          {Math.round(transform.scale * 100)}%
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => adjustZoom(0.2)}
          aria-label="Zoom in"
        >
          <Plus className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={fitToView}
          aria-label="Fit to view"
        >
          <Maximize2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
