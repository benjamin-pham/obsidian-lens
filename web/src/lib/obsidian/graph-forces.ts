import type { GraphSettings } from "./graph-settings";

export interface ForceParams {
  centerStrength: number;
  chargeStrength: number;
  linkStrength: number;
  linkDistance: number;
}

/**
 * Converts UI force slider values into d3-force simulation parameters.
 */
export function computeForceParams(
  forces: GraphSettings["forces"]
): ForceParams {
  return {
    centerStrength: forces.centerForce * 0.15,
    chargeStrength: -(forces.repelForce * 25 + 20),
    linkStrength: forces.linkForce * 0.8,
    linkDistance: forces.linkDistance,
  };
}

/**
 * Computes rendered node radius from link degree, display nodeSize multiplier, and active state.
 */
export function computeNodeRadius(
  degree: number,
  nodeSize: number,
  isCurrent: boolean
): number {
  const base = isCurrent ? 5.5 : 4;
  return (base + Math.min(Math.sqrt(Math.max(0, degree)) * 1.8, 10)) * nodeSize;
}

/**
 * Computes interpolated label opacity in [0, 1] from current zoom scale and textFadeThreshold.
 */
export function computeLabelAlpha(
  globalScale: number,
  textFadeThreshold: number
): number {
  const fadeStart = Math.pow(1.4, textFadeThreshold) * 0.65;
  const fadeEnd = fadeStart * 2.0;
  if (globalScale <= fadeStart) return 0;
  if (globalScale >= fadeEnd) return 1;
  return (globalScale - fadeStart) / (fadeEnd - fadeStart);
}

/**
 * Computes a zoom/pan transform that fits all graph points into the viewport.
 */
export function computeFitTransform(
  points: Array<{ x: number; y: number }>,
  width: number,
  height: number,
  padding = 48,
  maxFitZoom = 2.0
): { x: number; y: number; k: number } {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);

  if (points.length === 0) {
    return { x: safeWidth / 2, y: safeHeight / 2, k: 1 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  if (!Number.isFinite(minX)) {
    return { x: safeWidth / 2, y: safeHeight / 2, k: 1 };
  }

  const bboxWidth = maxX - minX;
  const bboxHeight = maxY - minY;
  const availWidth = Math.max(1, safeWidth - padding * 2);
  const availHeight = Math.max(1, safeHeight - padding * 2);

  let k = maxFitZoom;
  if (bboxWidth > 1e-3 || bboxHeight > 1e-3) {
    const scaleX = bboxWidth > 1e-3 ? availWidth / bboxWidth : maxFitZoom;
    const scaleY = bboxHeight > 1e-3 ? availHeight / bboxHeight : maxFitZoom;
    k = Math.max(0.1, Math.min(maxFitZoom, scaleX, scaleY));
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  return {
    x: safeWidth / 2 - centerX * k,
    y: safeHeight / 2 - centerY * k,
    k,
  };
}
