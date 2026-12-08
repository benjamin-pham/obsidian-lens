import type {
  CanvasBounds,
  CanvasSide,
  ResolvedCanvasEdge,
  ResolvedCanvasNode,
} from "./types";

export interface CanvasColorStyle {
  border: string;
  background: string;
  stroke: string;
}

const PRESET_COLORS: Record<string, CanvasColorStyle> = {
  "1": {
    border: "rgb(239 68 68 / 0.7)",
    background: "rgb(239 68 68 / 0.1)",
    stroke: "rgb(239 68 68)",
  },
  "2": {
    border: "rgb(249 115 22 / 0.7)",
    background: "rgb(249 115 22 / 0.1)",
    stroke: "rgb(249 115 22)",
  },
  "3": {
    border: "rgb(234 179 8 / 0.7)",
    background: "rgb(234 179 8 / 0.1)",
    stroke: "rgb(234 179 8)",
  },
  "4": {
    border: "rgb(34 197 94 / 0.7)",
    background: "rgb(34 197 94 / 0.1)",
    stroke: "rgb(34 197 94)",
  },
  "5": {
    border: "rgb(6 182 212 / 0.7)",
    background: "rgb(6 182 212 / 0.1)",
    stroke: "rgb(6 182 212)",
  },
  "6": {
    border: "rgb(168 85 247 / 0.7)",
    background: "rgb(168 85 247 / 0.1)",
    stroke: "rgb(168 85 247)",
  },
};

/**
 * Resolves JSON Canvas 1.0 preset color ("1"-"6") or hex color (#rgb / #rrggbb).
 */
export function resolveCanvasColor(color?: string): CanvasColorStyle | null {
  if (!color || typeof color !== "string") return null;
  const trimmed = color.trim();
  if (Object.hasOwn(PRESET_COLORS, trimmed)) {
    return PRESET_COLORS[trimmed];
  }
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return {
      border: trimmed,
      background: `${trimmed}1f`,
      stroke: trimmed,
    };
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    const expanded = `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
    return {
      border: trimmed,
      background: `${expanded}1f`,
      stroke: trimmed,
    };
  }
  return null;
}

function getSideAnchor(
  node: ResolvedCanvasNode,
  side: CanvasSide
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case "left":
      return { x: node.x, y: node.y + node.height / 2 };
  }
}

function getControlPoint(
  anchor: { x: number; y: number },
  side: CanvasSide,
  offset: number
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: anchor.x, y: anchor.y - offset };
    case "right":
      return { x: anchor.x + offset, y: anchor.y };
    case "bottom":
      return { x: anchor.x, y: anchor.y + offset };
    case "left":
      return { x: anchor.x - offset, y: anchor.y };
  }
}

function inferSides(
  from: ResolvedCanvasNode,
  to: ResolvedCanvasNode
): { fromSide: CanvasSide; toSide: CanvasSide } {
  const fx = from.x + from.width / 2;
  const fy = from.y + from.height / 2;
  const tx = to.x + to.width / 2;
  const ty = to.y + to.height / 2;
  const dx = tx - fx;
  const dy = ty - fy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: "right", toSide: "left" }
      : { fromSide: "left", toSide: "right" };
  }
  return dy >= 0
    ? { fromSide: "bottom", toSide: "top" }
    : { fromSide: "top", toSide: "bottom" };
}

export interface EdgeGeometry {
  path: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  midX: number;
  midY: number;
}

/**
 * Computes cubic Bezier SVG path and label midpoint for a JSON Canvas edge.
 */
export function computeEdgeGeometry(
  edge: ResolvedCanvasEdge,
  nodeMap: Map<string, ResolvedCanvasNode>
): EdgeGeometry | null {
  const from = nodeMap.get(edge.fromNode);
  const to = nodeMap.get(edge.toNode);
  if (!from || !to) return null;

  const inferred = inferSides(from, to);
  const fromSide = edge.fromSide ?? inferred.fromSide;
  const toSide = edge.toSide ?? inferred.toSide;

  const p1 = getSideAnchor(from, fromSide);
  const p2 = getSideAnchor(to, toSide);
  const distance = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const offset = Math.max(40, Math.min(200, distance * 0.35));

  const c1 = getControlPoint(p1, fromSide, offset);
  const c2 = getControlPoint(p2, toSide, offset);

  // Cubic Bezier evaluated at t = 0.5
  const midX = 0.125 * p1.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * p2.y;

  return {
    path: `M ${p1.x} ${p1.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${p2.x} ${p2.y}`,
    x1: p1.x,
    y1: p1.y,
    x2: p2.x,
    y2: p2.y,
    midX,
    midY,
  };
}

/**
 * Computes pan/zoom transform to fit canvas bounds inside a viewport.
 */
export function computeFitTransform(
  bounds: CanvasBounds | null,
  viewportWidth: number,
  viewportHeight: number,
  padding = 48
): { tx: number; ty: number; scale: number } {
  if (!bounds || viewportWidth <= 0 || viewportHeight <= 0) {
    return { tx: 0, ty: 0, scale: 1 };
  }

  const availW = Math.max(1, viewportWidth - padding * 2);
  const availH = Math.max(1, viewportHeight - padding * 2);
  const rawScale = Math.min(availW / bounds.width, availH / bounds.height);
  const scale = Math.max(0.15, Math.min(1.5, rawScale));

  const tx = (viewportWidth - bounds.width * scale) / 2 - bounds.minX * scale;
  const ty = (viewportHeight - bounds.height * scale) / 2 - bounds.minY * scale;

  return { tx, ty, scale };
}
