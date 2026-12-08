import { describe, expect, it } from "vitest";
import {
  computeEdgeGeometry,
  computeFitTransform,
  resolveCanvasColor,
} from "@/lib/obsidian/canvas-geometry";
import type {
  ResolvedCanvasEdge,
  ResolvedCanvasNode,
} from "@/lib/obsidian/types";

describe("canvas-geometry", () => {
  it("resolves Obsidian preset colors 1-6 and valid hex strings while rejecting invalid colors", () => {
    expect(resolveCanvasColor("1")).not.toBeNull();
    expect(resolveCanvasColor("6")).not.toBeNull();
    expect(resolveCanvasColor("#3b82f6")).toEqual({
      border: "#3b82f6",
      background: "#3b82f61f",
      stroke: "#3b82f6",
    });
    expect(resolveCanvasColor("#abc")?.border).toBe("#abc");
    expect(resolveCanvasColor("99")).toBeNull();
    expect(resolveCanvasColor("javascript:alert(1)")).toBeNull();
  });

  it("computes cubic Bezier edge geometry with explicit or auto sides and midpoint", () => {
    const a: ResolvedCanvasNode = {
      id: "a",
      type: "text",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    };
    const b: ResolvedCanvasNode = {
      id: "b",
      type: "text",
      x: 400,
      y: 0,
      width: 200,
      height: 100,
    };
    const nodeMap = new Map([
      ["a", a],
      ["b", b],
    ]);

    const edge: ResolvedCanvasEdge = {
      id: "e1",
      fromNode: "a",
      fromEnd: "none",
      toNode: "b",
      toEnd: "arrow",
    };

    const geom = computeEdgeGeometry(edge, nodeMap);
    expect(geom).not.toBeNull();
    expect(geom?.x1).toBe(200);
    expect(geom?.y1).toBe(50);
    expect(geom?.x2).toBe(400);
    expect(geom?.y2).toBe(50);
    expect(geom?.midX).toBe(300);
    expect(geom?.midY).toBe(50);
    expect(geom?.path).toMatch(/^M 200 50 C /);

    expect(
      computeEdgeGeometry({ ...edge, toNode: "missing" }, nodeMap)
    ).toBeNull();
  });

  it("computes centered fit transform clamped between 0.15 and 1.5", () => {
    const fit = computeFitTransform(
      { minX: 0, minY: 0, maxX: 1000, maxY: 500, width: 1000, height: 500 },
      1200,
      800,
      48
    );
    expect(fit.scale).toBeCloseTo(1.104, 2);
    expect(fit.tx).toBeGreaterThan(0);
    expect(fit.ty).toBeGreaterThan(0);

    const tiny = computeFitTransform(
      { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 },
      1200,
      800
    );
    expect(tiny.scale).toBe(1.5);

    const huge = computeFitTransform(
      { minX: 0, minY: 0, maxX: 50000, maxY: 50000, width: 50000, height: 50000 },
      800,
      600
    );
    expect(huge.scale).toBe(0.15);
  });
});
