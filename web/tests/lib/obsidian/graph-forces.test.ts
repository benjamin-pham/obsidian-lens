import { describe, expect, it } from "vitest";
import {
  computeFitTransform,
  computeForceParams,
  computeLabelAlpha,
  computeNodeRadius,
} from "@/lib/obsidian/graph-forces";

describe("graph-forces", () => {
  it("maps UI force sliders to d3-force parameters", () => {
    const params = computeForceParams({
      centerForce: 0.5,
      repelForce: 10,
      linkForce: 0.5,
      linkDistance: 120,
    });
    expect(params.centerStrength).toBeCloseTo(0.075);
    expect(params.chargeStrength).toBe(-270);
    expect(params.linkStrength).toBeCloseTo(0.4);
    expect(params.linkDistance).toBe(120);
  });

  it("scales node radius by degree, nodeSize, and current state", () => {
    const r0 = computeNodeRadius(0, 1, false);
    const r9 = computeNodeRadius(9, 1, false);
    const rCurrent = computeNodeRadius(0, 1, true);
    expect(r0).toBe(4);
    expect(r9).toBeGreaterThan(r0);
    expect(rCurrent).toBe(5.5);
    expect(computeNodeRadius(0, 2, false)).toBe(8);
  });

  it("interpolates label alpha between 0 and 1 based on scale and textFadeThreshold", () => {
    expect(computeLabelAlpha(0.1, 0)).toBe(0);
    expect(computeLabelAlpha(3.0, 0)).toBe(1);
    expect(computeLabelAlpha(0.7, -2)).toBeGreaterThan(computeLabelAlpha(0.7, 2));
  });

  it("computes safe fit transform for empty, single-node, and multi-node graphs", () => {
    expect(computeFitTransform([], 800, 600)).toEqual({ x: 400, y: 300, k: 1 });

    const single = computeFitTransform([{ x: 50, y: -20 }], 800, 600);
    expect(Number.isFinite(single.k)).toBe(true);
    expect(single.k).toBeLessThanOrEqual(2.0);
    expect(single.x + 50 * single.k).toBeCloseTo(400);
    expect(single.y - 20 * single.k).toBeCloseTo(300);

    const multi = computeFitTransform(
      [
        { x: -200, y: -100 },
        { x: 200, y: 100 },
      ],
      800,
      600,
      40
    );
    expect(multi.k).toBeGreaterThan(0);
    expect(multi.k).toBeLessThanOrEqual(2.0);
    expect(multi.x).toBeCloseTo(400);
    expect(multi.y).toBeCloseTo(300);
  });
});
