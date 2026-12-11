import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { select } from "d3-selection";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { Application, Container, Graphics, Text } from "pixi.js";
import type { PreparedGraphData, PreparedGraphNode } from "@/lib/obsidian/graph-filter";
import {
  computeFitTransform,
  computeForceParams,
  computeLabelAlpha,
  computeNodeRadius,
} from "@/lib/obsidian/graph-forces";
import type { GraphSettings } from "@/lib/obsidian/graph-settings";
import type { GraphLink } from "@/lib/obsidian/types";
import type { TrailKind, TrailStep } from "@/lib/agent/ag-ui";

export interface GraphThemePalette {
  node: number;
  tagNode: number;
  activeNode: number;
  hoverNode: number;
  link: number;
  hoverLink: number;
  label: string;
  /** Accent used to draw the agent trail (rings, fills, emphasized edges). */
  trail: number;
}

/** Per-slug trail rendering state (strongest kind, first order). */
export interface TrailNodeState {
  kind: TrailKind;
  order: number;
}

/** Alpha of nodes/links outside the trail while a trail is shown. */
export const TRAIL_DIM_ALPHA = 0.25;
/** Radius multiplier for `opened` trail nodes. */
export const TRAIL_OPENED_SCALE = 1.5;

export interface GraphClickModifiers {
  ctrlOrMeta: boolean;
  middleButton: boolean;
}

export interface GraphEngineCallbacks {
  onHoverNode?: (
    node: PreparedGraphNode | null,
    screenPos: { x: number; y: number } | null
  ) => void;
  onClickNode?: (node: PreparedGraphNode, mods: GraphClickModifiers) => void;
  onContextMenuNode?: (node: PreparedGraphNode, clientX: number, clientY: number) => boolean;
  onAnimateStateChange?: (animating: boolean) => void;
  onContextLost?: () => void;
}

interface SimNode extends PreparedGraphNode, SimulationNodeDatum {
  x: number;
  y: number;
  currentAlpha: number;
  targetAlpha: number;
  radius: number;
  gfx?: Graphics;
  labelGfx?: Text;
  /** Order badge for `opened` trail nodes (created lazily, only for those). */
  orderGfx?: Text;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  sourceId: string;
  targetId: string;
  currentAlpha: number;
  targetAlpha: number;
  /** True when the link joins two consecutive trail steps. */
  trail?: boolean;
}

const DARK_PALETTE: GraphThemePalette = {
  node: 0xa1a1aa,
  tagNode: 0x34d399,
  activeNode: 0x818cf8,
  hoverNode: 0xa5b4fc,
  link: 0x71717a,
  hoverLink: 0x818cf8,
  label: "#e4e4e7",
  trail: 0xf59e0b,
};

const LIGHT_PALETTE: GraphThemePalette = {
  node: 0x52525b,
  tagNode: 0x059669,
  activeNode: 0x4f46e5,
  hoverNode: 0x6366f1,
  link: 0xa1a1aa,
  hoverLink: 0x4f46e5,
  label: "#18181b",
  trail: 0xd97706,
};

function parseHexColor(hex: string | undefined, fallback: number): number {
  if (!hex) return fallback;
  const clean = hex.replace("#", "");
  const parsed = Number.parseInt(clean, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getEndpointId(endpoint: string | { id: string }): string {
  return typeof endpoint === "string" ? endpoint : endpoint.id;
}

const TRAIL_KIND_RANK: Record<TrailKind, number> = { visited: 0, read: 1, opened: 2 };

/**
 * Computes a deterministic BFS timelapse order starting from the highest-degree hubs outward.
 */
export function computeAnimationOrder(
  nodes: PreparedGraphNode[],
  links: GraphLink[]
): string[] {
  const adjacency = new Map<string, string[]>();
  for (const node of nodes) {
    adjacency.set(node.id, []);
  }
  for (const link of links) {
    const s = getEndpointId(link.source as string | { id: string });
    const t = getEndpointId(link.target as string | { id: string });
    adjacency.get(s)?.push(t);
    adjacency.get(t)?.push(s);
  }

  const sortedByDegree = [...nodes].sort(
    (a, b) => b.degree - a.degree || a.id.localeCompare(b.id)
  );

  const visited = new Set<string>();
  const order: string[] = [];

  for (const seed of sortedByDegree) {
    if (visited.has(seed.id)) continue;
    const queue = [seed.id];
    visited.add(seed.id);

    while (queue.length > 0) {
      const id = queue.shift()!;
      order.push(id);
      const neighbors = [...(adjacency.get(id) ?? [])].sort((a, b) =>
        a.localeCompare(b)
      );
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }

  return order;
}

/**
 * Client-only PixiJS WebGL + d3-force + d3-zoom graph engine.
 * Runs physics, hover opacity lerping, and pan/zoom outside React's render cycle.
 */
export class GraphEngine {
  private container: HTMLElement;
  private settings: GraphSettings;
  private palette: GraphThemePalette;
  private callbacks: GraphEngineCallbacks;

  private pixi: typeof import("pixi.js") | null = null;
  private app: Application | null = null;
  private viewportContainer: Container | null = null;
  private linksGraphics: Graphics | null = null;
  private nodesContainer: Container | null = null;
  private labelsContainer: Container | null = null;
  private trailLabelsContainer: Container | null = null;

  private simulation: Simulation<SimNode, SimLink> | null = null;
  private zoomBehavior: ZoomBehavior<HTMLCanvasElement, unknown> | null = null;
  private transform: ZoomTransform = zoomIdentity;

  private simNodes: SimNode[] = [];
  private simLinks: SimLink[] = [];
  private nodeById = new Map<string, SimNode>();
  private adjacency = new Map<string, Set<string>>();
  private currentSlug?: string;
  private hoveredNodeId: string | null = null;
  private lastHoveredId: string | null = null;

  // Agent trail overlay: raw steps (re-applied on setData) + resolved per-slug state.
  private trailSteps: TrailStep[] | null = null;
  private trailState = new Map<string, TrailNodeState>();
  /** 1-based position in the trail sequence, used for the `opened` badge. */
  private trailSeq = new Map<string, number>();
  private nodeBySlug = new Map<string, SimNode>();

  private width = 300;
  private height = 300;
  private destroyed = false;
  private hasInitialFit = false;

  // Drag state
  private dragNode: SimNode | null = null;
  private dragStartScreen: { x: number; y: number } | null = null;
  private isDraggingNode = false;
  private dragButton = 0;

  // Timelapse animation state
  private animating = false;
  private animationOrder: string[] = [];
  private animationVisibleSet: Set<string> | null = null;
  private animationTimer: number | null = null;

  // Bound DOM listeners for cleanup
  private onPointerMoveBound: ((e: PointerEvent) => void) | null = null;
  private onPointerUpBound: ((e: PointerEvent) => void) | null = null;
  private onPointerLeaveBound: (() => void) | null = null;
  private onDblClickBound: ((e: MouseEvent) => void) | null = null;
  private onContextMenuBound: ((e: MouseEvent) => void) | null = null;
  private onContextLostBound: ((e: Event) => void) | null = null;

  constructor(
    container: HTMLElement,
    initialSettings: GraphSettings,
    isDark: boolean,
    callbacks: GraphEngineCallbacks = {}
  ) {
    this.container = container;
    this.settings = initialSettings;
    this.palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
    this.callbacks = callbacks;

    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.width = Math.floor(rect.width);
      this.height = Math.floor(rect.height);
    }
  }

  async init(): Promise<void> {
    if (this.destroyed || typeof window === "undefined") return;

    // CSP forbids 'unsafe-eval'; Pixi's default shader/uniform sync codegen uses
    // `new Function`. This side-effect import installs the CSP-safe polyfills and
    // must run before any Application/renderer is created.
    await import("pixi.js/unsafe-eval");
    const pixi = await import("pixi.js");
    if (this.destroyed) return;
    this.pixi = pixi;

    const app = new pixi.Application();
    await app.init({
      width: this.width,
      height: this.height,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: "webgl",
    });

    if (this.destroyed) {
      app.destroy(true, { children: true });
      return;
    }

    this.app = app;
    app.canvas.style.display = "block";
    app.canvas.style.width = "100%";
    app.canvas.style.height = "100%";
    this.container.appendChild(app.canvas);

    this.viewportContainer = new pixi.Container();
    this.linksGraphics = new pixi.Graphics();
    this.nodesContainer = new pixi.Container();
    this.labelsContainer = new pixi.Container();
    this.trailLabelsContainer = new pixi.Container();

    this.viewportContainer.addChild(this.linksGraphics);
    this.viewportContainer.addChild(this.nodesContainer);
    this.viewportContainer.addChild(this.labelsContainer);
    this.viewportContainer.addChild(this.trailLabelsContainer);
    app.stage.addChild(this.viewportContainer);

    this.transform = zoomIdentity.translate(this.width / 2, this.height / 2);
    this.applyTransformToViewport();

    this.setupZoom();
    this.setupPointerEvents();
    this.rebuildSceneNodes();

    app.ticker.add(this.onTick);
  }

  private setupZoom(): void {
    if (!this.app) return;
    const canvas = this.app.canvas;

    const zb = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.1, 8])
      .filter((event: Event) => {
        if (event.type === "dblclick") return false;
        if (event.type === "mousedown" || event.type === "pointerdown") {
          const pe = event as MouseEvent;
          if (pe.button === 1) return false;
          const rect = canvas.getBoundingClientRect();
          const hit = this.hitTest(pe.clientX - rect.left, pe.clientY - rect.top);
          if (hit) return false;
        }
        return true;
      })
      .on("zoom", (event) => {
        if (this.destroyed) return;
        this.transform = event.transform;
        this.applyTransformToViewport();
      });

    this.zoomBehavior = zb;
    const sel = select(canvas);
    sel.call(zb).call(zb.transform, this.transform);
  }

  handleContextMenu(e: MouseEvent, rect: { left: number; top: number }): void {
    const node = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (!node || node.kind === "tag") return;
    if (this.callbacks.onContextMenuNode?.(node, e.clientX, e.clientY) === true) {
      e.preventDefault();
    }
  }

  private setupPointerEvents(): void {
    if (!this.app) return;
    const canvas = this.app.canvas;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 1) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = this.hitTest(sx, sy);
      if (!hit) return;

      e.stopPropagation();
      this.dragNode = hit;
      this.dragStartScreen = { x: sx, y: sy };
      this.isDraggingNode = false;
      this.dragButton = e.button;
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.dragNode && this.dragStartScreen) {
        const dx = sx - this.dragStartScreen.x;
        const dy = sy - this.dragStartScreen.y;
        if (!this.isDraggingNode && Math.hypot(dx, dy) > 5) {
          this.isDraggingNode = true;
          this.simulation?.alphaTarget(0.3).restart();
        }
        if (this.isDraggingNode) {
          const [gx, gy] = this.transform.invert([sx, sy]);
          this.dragNode.fx = gx;
          this.dragNode.fy = gy;
        }
        return;
      }

      if (e.target !== canvas) return;
      const hit = this.hitTest(sx, sy);
      const nextId = hit ? hit.id : null;
      canvas.style.cursor = hit ? "pointer" : "grab";

      if (nextId !== this.hoveredNodeId) {
        this.hoveredNodeId = nextId;
        this.updateHoverTargets();
      }
      if (hit) {
        this.callbacks.onHoverNode?.(hit, { x: e.clientX, y: e.clientY });
      } else {
        this.callbacks.onHoverNode?.(null, null);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.dragNode) return;
      const node = this.dragNode;
      const wasDragging = this.isDraggingNode;
      const button = this.dragButton;

      this.dragNode = null;
      this.dragStartScreen = null;
      this.isDraggingNode = false;

      if (wasDragging) {
        node.fx = null;
        node.fy = null;
        this.simulation?.alphaTarget(0);
      } else {
        this.callbacks.onClickNode?.(node, {
          ctrlOrMeta: e.ctrlKey || e.metaKey,
          middleButton: button === 1 || e.button === 1,
        });
      }
    };

    const onPointerLeave = () => {
      if (!this.dragNode && this.hoveredNodeId !== null) {
        this.hoveredNodeId = null;
        this.updateHoverTargets();
        this.callbacks.onHoverNode?.(null, null);
      }
    };

    const onDblClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (!hit) {
        this.zoomToFit(300);
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      this.handleContextMenu(e, canvas.getBoundingClientRect());
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.callbacks.onContextLost?.();
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("webglcontextlost", onContextLost);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    this.onPointerMoveBound = onPointerMove;
    this.onPointerUpBound = onPointerUp;
    this.onPointerLeaveBound = onPointerLeave;
    this.onDblClickBound = onDblClick;
    this.onContextMenuBound = onContextMenu;
    this.onContextLostBound = onContextLost;
  }

  private hitTest(screenX: number, screenY: number): SimNode | null {
    const [gx, gy] = this.transform.invert([screenX, screenY]);
    const pad = 4 / Math.max(0.2, this.transform.k);
    let closest: SimNode | null = null;
    let bestDist = Infinity;

    for (let i = this.simNodes.length - 1; i >= 0; i--) {
      const node = this.simNodes[i];
      if (this.animationVisibleSet && !this.animationVisibleSet.has(node.id)) {
        continue;
      }
      const dist = Math.hypot(gx - node.x, gy - node.y);
      const hitRadius = node.radius + pad;
      if (dist <= hitRadius && dist < bestDist) {
        bestDist = dist;
        closest = node;
      }
    }
    return closest;
  }

  private applyTransformToViewport(): void {
    if (!this.viewportContainer) return;
    this.viewportContainer.position.set(this.transform.x, this.transform.y);
    this.viewportContainer.scale.set(this.transform.k);
  }

  resize(width: number, height: number): void {
    if (this.destroyed || width <= 0 || height <= 0) return;
    this.width = Math.floor(width);
    this.height = Math.floor(height);
    if (this.app) {
      this.app.renderer.resize(this.width, this.height);
    }
  }

  setData(data: PreparedGraphData, currentSlug?: string): void {
    this.currentSlug = currentSlug;
    this.stopAnimate();

    const prevCoords = new Map<string, { x: number; y: number; vx?: number; vy?: number }>();
    for (const n of this.simNodes) {
      prevCoords.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy });
    }

    const count = Math.max(1, data.nodes.length);
    this.simNodes = data.nodes.map((node, idx) => {
      const prev = prevCoords.get(node.id);
      const angle = (idx / count) * Math.PI * 2;
      const spread = Math.min(180, 25 + Math.sqrt(count) * 14);
      return {
        ...node,
        x: prev?.x ?? Math.cos(angle) * spread,
        y: prev?.y ?? Math.sin(angle) * spread,
        vx: prev?.vx ?? 0,
        vy: prev?.vy ?? 0,
        currentAlpha: 1,
        targetAlpha: 1,
        radius: 0,
      };
    });

    this.nodeById = new Map(this.simNodes.map((n) => [n.id, n]));
    this.nodeBySlug = new Map();
    for (const n of this.simNodes) {
      if (n.slug !== "") this.nodeBySlug.set(n.slug, n);
    }
    this.adjacency = new Map(this.simNodes.map((n) => [n.id, new Set()]));

    this.simLinks = [];
    for (const link of data.links) {
      const sourceId = getEndpointId(link.source as string | { id: string });
      const targetId = getEndpointId(link.target as string | { id: string });
      if (!this.nodeById.has(sourceId) || !this.nodeById.has(targetId)) continue;
      this.adjacency.get(sourceId)?.add(targetId);
      this.adjacency.get(targetId)?.add(sourceId);
      this.simLinks.push({
        source: sourceId,
        target: targetId,
        sourceId,
        targetId,
        currentAlpha: 1,
        targetAlpha: 1,
      });
    }

    this.animationOrder = computeAnimationOrder(data.nodes, data.links);
    this.hoveredNodeId = null;
    this.lastHoveredId = null;

    // Re-resolve the trail against the new node set (no redraw: scene is rebuilt below).
    this.resolveTrail();
    for (const node of this.simNodes) {
      node.radius = this.computeRadius(node);
    }
    this.markTrailLinks();
    this.updateAlphaTargets();

    this.rebuildSimulation();
    this.rebuildSceneNodes();

    if (!this.hasInitialFit && this.simNodes.length > 0) {
      this.hasInitialFit = true;
      for (let i = 0; i < 40; i++) {
        this.simulation?.tick();
      }
      this.zoomToFit(0);
    }
  }

  setDisplay(display: GraphSettings["display"]): void {
    this.settings = { ...this.settings, display };
    for (const node of this.simNodes) {
      node.radius = this.computeRadius(node);
    }
    this.redrawNodeGraphics();
  }

  /**
   * Overlays the agent trail: visited = accent ring, read = accent fill,
   * opened = 1.5x radius + order badge; edges between consecutive trail steps
   * are emphasized and every other node/link is dimmed. `null` (or `[]`)
   * restores normal rendering. Only styling changes: the force simulation is
   * not restarted and the scene graph is not rebuilt.
   */
  setTrail(trail: TrailStep[] | null): void {
    if (this.destroyed) return;
    const next = trail && trail.length > 0 ? trail : null;
    if (next === null && this.trailSteps === null) return;

    const before = new Set(this.trailState.keys());
    this.trailSteps = next;
    this.resolveTrail();
    this.markTrailLinks();

    // Only nodes whose trail styling may have changed are redrawn.
    const touched = new Set<string>(before);
    for (const slug of this.trailState.keys()) touched.add(slug);
    for (const slug of touched) {
      const node = this.nodeBySlug.get(slug);
      if (!node) continue;
      node.radius = this.computeRadius(node);
      this.redrawNode(node);
    }
    this.syncOrderLabels(touched);
    this.updateAlphaTargets();
  }

  /** Resolved trail state keyed by slug (only slugs present in the graph). */
  getTrailState(): Map<string, TrailNodeState> {
    return new Map(this.trailState);
  }

  private resolveTrail(): void {
    this.trailState = new Map();
    this.trailSeq = new Map();
    if (!this.trailSteps) return;
    let seq = 0;
    for (const step of this.trailSteps) {
      seq += 1;
      if (!this.nodeBySlug.has(step.slug)) continue;
      const prev = this.trailState.get(step.slug);
      if (prev) {
        // Strongest kind wins, first order is kept (mirrors the agent store).
        if (TRAIL_KIND_RANK[step.kind] > TRAIL_KIND_RANK[prev.kind]) {
          this.trailState.set(step.slug, { kind: step.kind, order: prev.order });
        }
        continue;
      }
      this.trailState.set(step.slug, { kind: step.kind, order: step.order });
      this.trailSeq.set(step.slug, seq);
    }
  }

  /** Flags links that join consecutive steps of the trail sequence. */
  private markTrailLinks(): void {
    const pairs = new Set<string>();
    const steps = this.trailSteps;
    if (steps) {
      for (let i = 1; i < steps.length; i++) {
        const a = this.nodeBySlug.get(steps[i - 1].slug);
        const b = this.nodeBySlug.get(steps[i].slug);
        if (!a || !b || a === b) continue;
        pairs.add(`${a.id}\u0000${b.id}`);
        pairs.add(`${b.id}\u0000${a.id}`);
      }
    }
    for (const link of this.simLinks) {
      link.trail = pairs.size > 0 && pairs.has(`${link.sourceId}\u0000${link.targetId}`);
    }
  }

  private trailOf(node: SimNode): TrailNodeState | undefined {
    return node.slug === "" ? undefined : this.trailState.get(node.slug);
  }

  private computeRadius(node: SimNode): number {
    const isCurrent = this.currentSlug === node.slug && node.slug !== "";
    const base = computeNodeRadius(
      node.degree,
      this.settings.display.nodeSize,
      isCurrent
    );
    return this.trailOf(node)?.kind === "opened" ? base * TRAIL_OPENED_SCALE : base;
  }

  /** Creates/destroys order badges for `opened` nodes among `slugs`. */
  private syncOrderLabels(slugs: Iterable<string>): void {
    for (const slug of slugs) {
      const node = this.nodeBySlug.get(slug);
      if (!node) continue;
      const opened = this.trailOf(node)?.kind === "opened";
      const label = opened ? String(this.trailSeq.get(slug) ?? "") : "";
      if (!opened || !this.pixi || !this.trailLabelsContainer) {
        if (node.orderGfx) {
          node.orderGfx.destroy();
          node.orderGfx = undefined;
        }
        continue;
      }
      if (node.orderGfx) {
        node.orderGfx.text = label;
        continue;
      }
      const text = new this.pixi.Text({
        text: label,
        style: {
          fontFamily: "sans-serif",
          fontSize: 11,
          fontWeight: "700",
          fill: "#ffffff",
        },
      });
      text.anchor.set(0.5, 0.5);
      this.trailLabelsContainer.addChild(text);
      node.orderGfx = text;
    }
  }

  setForces(forces: GraphSettings["forces"]): void {
    this.settings = { ...this.settings, forces };
    if (!this.simulation) return;
    const params = computeForceParams(forces);
    (this.simulation.force("x") as ReturnType<typeof forceX<SimNode>> | undefined)?.strength(
      params.centerStrength
    );
    (this.simulation.force("y") as ReturnType<typeof forceY<SimNode>> | undefined)?.strength(
      params.centerStrength
    );
    (
      this.simulation.force("charge") as ReturnType<typeof forceManyBody<SimNode>> | undefined
    )?.strength(params.chargeStrength);
    const linkForce = this.simulation.force("link") as
      | ReturnType<typeof forceLink<SimNode, SimLink>>
      | undefined;
    linkForce?.distance(params.linkDistance).strength(params.linkStrength);
    this.simulation.alpha(0.3).restart();
  }

  setTheme(isDark: boolean): void {
    this.palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
    this.redrawNodeGraphics();
    for (const node of this.simNodes) {
      if (node.labelGfx) {
        node.labelGfx.style.fill = this.palette.label;
      }
    }
  }

  zoomToFit(durationMs = 300): void {
    if (!this.app || !this.zoomBehavior) return;
    const activeNodes = this.animationVisibleSet
      ? this.simNodes.filter((n) => this.animationVisibleSet!.has(n.id))
      : this.simNodes;
    const fit = computeFitTransform(activeNodes, this.width, this.height);
    const next = zoomIdentity.translate(fit.x, fit.y).scale(fit.k);
    const sel = select(this.app.canvas);
    if (durationMs > 0) {
      sel.transition().duration(durationMs).call(this.zoomBehavior.transform, next);
    } else {
      sel.call(this.zoomBehavior.transform, next);
    }
  }

  zoomBy(factor: number, durationMs = 200): void {
    if (!this.app || !this.zoomBehavior) return;
    const sel = select(this.app.canvas);
    if (durationMs > 0) {
      sel.transition().duration(durationMs).call(this.zoomBehavior.scaleBy, factor);
    } else {
      sel.call(this.zoomBehavior.scaleBy, factor);
    }
  }

  toggleAnimate(): void {
    if (this.animating) {
      this.stopAnimate();
      return;
    }
    if (this.animationOrder.length === 0) return;

    this.animating = true;
    this.callbacks.onAnimateStateChange?.(true);
    this.animationVisibleSet = new Set();
    let idx = 0;
    const total = this.animationOrder.length;
    const stepMs = 45;
    const batchSize = Math.max(1, Math.ceil(total / 90));

    this.simulation?.alpha(0.35).restart();

    const step = () => {
      if (!this.animating || this.destroyed) return;
      for (let i = 0; i < batchSize && idx < total; i++) {
        this.animationVisibleSet!.add(this.animationOrder[idx++]);
      }
      if (idx >= total) {
        this.stopAnimate();
        return;
      }
      this.animationTimer = window.setTimeout(step, stepMs);
    };

    step();
  }

  stopAnimate(): void {
    if (this.animationTimer !== null) {
      window.clearTimeout(this.animationTimer);
      this.animationTimer = null;
    }
    const wasAnimating = this.animating;
    this.animating = false;
    this.animationVisibleSet = null;
    if (wasAnimating) {
      this.callbacks.onAnimateStateChange?.(false);
    }
  }

  private rebuildSimulation(): void {
    this.simulation?.stop();
    const params = computeForceParams(this.settings.forces);

    this.simulation = forceSimulation<SimNode>(this.simNodes)
      .force("x", forceX<SimNode>(0).strength(params.centerStrength))
      .force("y", forceY<SimNode>(0).strength(params.centerStrength))
      .force("charge", forceManyBody<SimNode>().strength(params.chargeStrength))
      .force(
        "link",
        forceLink<SimNode, SimLink>(this.simLinks)
          .id((d) => d.id)
          .distance(params.linkDistance)
          .strength(params.linkStrength)
      )
      .alphaDecay(0.025)
      .velocityDecay(0.35);
  }

  private rebuildSceneNodes(): void {
    if (!this.pixi || !this.nodesContainer || !this.labelsContainer) return;

    for (const child of this.nodesContainer.removeChildren()) {
      child.destroy();
    }
    for (const child of this.labelsContainer.removeChildren()) {
      child.destroy();
    }
    if (this.trailLabelsContainer) {
      for (const child of this.trailLabelsContainer.removeChildren()) {
        child.destroy();
      }
    }

    for (const node of this.simNodes) {
      const gfx = new this.pixi.Graphics();
      this.nodesContainer.addChild(gfx);
      node.gfx = gfx;

      const text = new this.pixi.Text({
        text: node.title || node.name,
        style: {
          fontFamily: "sans-serif",
          fontSize: 12,
          fill: this.palette.label,
        },
      });
      text.anchor.set(0.5, 0);
      this.labelsContainer.addChild(text);
      node.labelGfx = text;
      node.orderGfx = undefined;
    }

    this.syncOrderLabels(this.trailState.keys());
    this.redrawNodeGraphics();
  }

  private redrawNodeGraphics(): void {
    for (const node of this.simNodes) {
      this.redrawNode(node);
    }
  }

  private redrawNode(node: SimNode): void {
    if (!node.gfx) return;
    const g = node.gfx;
    const isCurrent = this.currentSlug === node.slug && node.slug !== "";
    const isHovered = this.hoveredNodeId === node.id;
    const trail = this.trailOf(node);

    let fillColor =
      node.kind === "tag" ? this.palette.tagNode : this.palette.node;
    if (node.groupColor) {
      fillColor = parseHexColor(node.groupColor, fillColor);
    }
    if (trail && trail.kind !== "visited") {
      fillColor = this.palette.trail;
    }
    if (isCurrent) {
      fillColor = this.palette.activeNode;
    }
    if (isHovered) {
      fillColor = this.palette.hoverNode;
    }

    g.clear();
    g.circle(0, 0, node.radius).fill({ color: fillColor });
    if (trail) {
      g.circle(0, 0, node.radius + 2).stroke({
        width: 2,
        color: this.palette.trail,
        alpha: 1,
      });
    } else if (isCurrent || isHovered) {
      g.circle(0, 0, node.radius + 1.5).stroke({
        width: 1.5,
        color: this.palette.hoverNode,
        alpha: 0.85,
      });
    }
  }

  private updateHoverTargets(): void {
    const prev = this.lastHoveredId;
    this.lastHoveredId = this.hoveredNodeId;
    this.updateAlphaTargets();
    // Only the previously and newly hovered nodes change fill/ring.
    if (prev) {
      const n = this.nodeById.get(prev);
      if (n) this.redrawNode(n);
    }
    if (this.hoveredNodeId && this.hoveredNodeId !== prev) {
      const n = this.nodeById.get(this.hoveredNodeId);
      if (n) this.redrawNode(n);
    }
  }

  /** Recomputes per-node/link target alpha from hover focus and trail dimming. */
  private updateAlphaTargets(): void {
    const hovered = this.hoveredNodeId;
    const neighbors = hovered ? this.adjacency.get(hovered) : undefined;
    const trailOn = this.trailState.size > 0;

    for (const node of this.simNodes) {
      let alpha = trailOn && !this.trailOf(node) ? TRAIL_DIM_ALPHA : 1;
      if (hovered && node.id !== hovered && !neighbors?.has(node.id)) {
        alpha = Math.min(alpha, 0.15);
      }
      node.targetAlpha = alpha;
    }

    for (const link of this.simLinks) {
      let alpha = trailOn && !link.trail ? TRAIL_DIM_ALPHA : 1;
      if (hovered && link.sourceId !== hovered && link.targetId !== hovered) {
        alpha = Math.min(alpha, 0.15);
      }
      link.targetAlpha = alpha;
    }
  }

  private onTick = (): void => {
    if (this.destroyed || !this.linksGraphics) return;

    const k = Math.max(0.1, this.transform.k);
    const baseLabelAlpha = computeLabelAlpha(
      k,
      this.settings.display.textFadeThreshold
    );
    const hovered = this.hoveredNodeId;
    const neighbors = hovered ? this.adjacency.get(hovered) : undefined;
    const labelScale = Math.min(1.6, Math.max(0.45, 1 / Math.pow(k, 0.75)));
    const trailOn = this.trailState.size > 0;

    for (const node of this.simNodes) {
      const visible =
        !this.animationVisibleSet || this.animationVisibleSet.has(node.id);
      node.currentAlpha += (node.targetAlpha - node.currentAlpha) * 0.2;

      if (node.gfx) {
        node.gfx.visible = visible;
        node.gfx.position.set(node.x, node.y);
        node.gfx.alpha = node.currentAlpha;
      }

      if (node.labelGfx) {
        const isFocus =
          node.id === hovered ||
          Boolean(neighbors?.has(node.id)) ||
          (this.currentSlug === node.slug && node.slug !== "") ||
          (trailOn && this.trailOf(node) !== undefined);
        const targetLabelAlpha = isFocus
          ? 1
          : baseLabelAlpha * node.currentAlpha;
        node.labelGfx.visible = visible && targetLabelAlpha > 0.02;
        if (node.labelGfx.visible) {
          node.labelGfx.position.set(node.x, node.y + node.radius + 3 / k);
          node.labelGfx.scale.set(labelScale);
          node.labelGfx.alpha = targetLabelAlpha;
        }
      }

      if (node.orderGfx) {
        node.orderGfx.visible = visible;
        node.orderGfx.position.set(node.x, node.y);
        node.orderGfx.scale.set(Math.max(0.6, Math.min(1, node.radius / 9)));
      }
    }

    const lg = this.linksGraphics;
    lg.clear();
    const showArrows = this.settings.display.showArrows;
    const thickness = this.settings.display.linkThickness / Math.pow(k, 0.35);

    for (const link of this.simLinks) {
      const s = link.source as SimNode;
      const t = link.target as SimNode;
      if (
        this.animationVisibleSet &&
        (!this.animationVisibleSet.has(s.id) || !this.animationVisibleSet.has(t.id))
      ) {
        continue;
      }
      link.currentAlpha += (link.targetAlpha - link.currentAlpha) * 0.2;

      const isHoverLink =
        hovered !== null && (link.sourceId === hovered || link.targetId === hovered);
      const isTrailLink = link.trail === true;
      const color = isTrailLink
        ? this.palette.trail
        : isHoverLink
          ? this.palette.hoverLink
          : this.palette.link;
      const alpha =
        (isTrailLink ? 0.95 : isHoverLink ? 0.85 : 0.35) * link.currentAlpha;
      const width = isTrailLink
        ? thickness * 2.5
        : isHoverLink
          ? thickness * 1.5
          : thickness;

      lg.moveTo(s.x, s.y)
        .lineTo(t.x, t.y)
        .stroke({
          width,
          color,
          alpha,
        });

      if (showArrows) {
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.hypot(dx, dy);
        if (dist > t.radius + 6) {
          const ux = dx / dist;
          const uy = dy / dist;
          const tipX = t.x - ux * (t.radius + 1.5);
          const tipY = t.y - uy * (t.radius + 1.5);
          const arrowLen = Math.max(5, thickness * 4.2);
          const arrowWidth = arrowLen * 0.55;
          const baseX = tipX - ux * arrowLen;
          const baseY = tipY - uy * arrowLen;
          const perpX = -uy * arrowWidth;
          const perpY = ux * arrowWidth;

          lg.poly([
            tipX,
            tipY,
            baseX + perpX,
            baseY + perpY,
            baseX - perpX,
            baseY - perpY,
          ]).fill({ color, alpha: Math.min(1, alpha + 0.2) });
        }
      }
    }
  };

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopAnimate();
    this.simulation?.stop();
    this.simulation = null;

    if (this.onPointerMoveBound) {
      window.removeEventListener("pointermove", this.onPointerMoveBound);
    }
    if (this.onPointerUpBound) {
      window.removeEventListener("pointerup", this.onPointerUpBound);
    }

    if (this.app) {
      const canvas = this.app.canvas;
      if (this.onPointerLeaveBound) {
        canvas.removeEventListener("pointerleave", this.onPointerLeaveBound);
      }
      if (this.onDblClickBound) {
        canvas.removeEventListener("dblclick", this.onDblClickBound);
      }
      if (this.onContextMenuBound) {
        canvas.removeEventListener("contextmenu", this.onContextMenuBound);
      }
      if (this.onContextLostBound) {
        canvas.removeEventListener("webglcontextlost", this.onContextLostBound);
      }
      // Stop in-flight zoom transitions (e.g. zoomToFit) and detach d3-zoom listeners.
      select(canvas).interrupt().on(".zoom", null);
      this.zoomBehavior = null;
      this.app.ticker.remove(this.onTick);
      this.app.destroy(true, { children: true });
      this.app = null;
    }
  }
}
