/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";

// Minimal Pixi stand-in so init() can build the scene without WebGL.
vi.mock("pixi.js/unsafe-eval", () => ({}));
vi.mock("pixi.js", () => {
  const point = () => ({ set: () => {} });
  class Node {
    children: Node[] = [];
    position = point();
    scale = point();
    anchor = point();
    visible = true;
    alpha = 1;
    destroyed = false;
    addChild(c: Node) {
      this.children.push(c);
      return c;
    }
    removeChildren() {
      const out = this.children;
      this.children = [];
      return out;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  class Container extends Node {}
  class Graphics extends Node {
    ops: string[] = [];
    clear() {
      this.ops = [];
      return this;
    }
    circle() {
      this.ops.push("circle");
      return this;
    }
    fill(o: { color: number }) {
      this.ops.push(`fill:${o.color}`);
      return this;
    }
    stroke(o: { color: number }) {
      this.ops.push(`stroke:${o.color}`);
      return this;
    }
    moveTo() {
      return this;
    }
    lineTo() {
      return this;
    }
    poly() {
      return this;
    }
  }
  class Text extends Node {
    text: string;
    style: unknown;
    constructor(o: { text: string; style: unknown }) {
      super();
      this.text = o.text;
      this.style = o.style;
    }
  }
  class Application {
    canvas = document.createElement("canvas");
    stage = new Container();
    ticker = { add: () => {}, remove: () => {} };
    renderer = { resize: () => {} };
    async init() {}
    destroy() {}
  }
  return { Application, Container, Graphics, Text };
});
import { GraphEngine } from "@/components/obsidian/graph-engine";
import type { PreparedGraphData, PreparedGraphNode } from "@/lib/obsidian/graph-filter";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";

function makeNode(id: string, degree = 1): PreparedGraphNode {
  return { id, name: id, title: id, slug: id, tags: [], folder: "", kind: "note", degree };
}

function data(): PreparedGraphData {
  return {
    nodes: [makeNode("a"), makeNode("b"), makeNode("c"), makeNode("d")],
    links: [
      { source: "a", target: "b" },
      { source: "b", target: "c" },
      { source: "c", target: "d" },
    ],
  };
}

function makeEngine(): GraphEngine {
  // Not init()ed: no Pixi/WebGL, data + trail state only (as in graph-engine.test.ts).
  return new GraphEngine(document.createElement("div"), createDefaultGraphSettings("global"), false);
}

type Internals = {
  simNodes: { id: string; radius: number; targetAlpha: number }[];
  simLinks: { sourceId: string; targetId: string; trail?: boolean; targetAlpha: number }[];
  simulation: unknown;
};

describe("GraphEngine.setTrail", () => {
  it("setTrail records kind/order per slug and ignores slugs not in the graph", () => {
    const engine = makeEngine();
    engine.setData(data());
    const internals = engine as unknown as Internals;
    const sim = internals.simulation;
    const radiusBefore = internals.simNodes.find((n) => n.id === "c")!.radius;

    engine.setTrail([
      { slug: "a", kind: "visited", order: 0 },
      { slug: "missing", kind: "read", order: 1 },
      { slug: "b", kind: "read", order: 2 },
      { slug: "c", kind: "opened", order: 3 },
    ]);

    const state = engine.getTrailState();
    expect([...state.keys()].sort()).toEqual(["a", "b", "c"]);
    expect(state.get("a")).toEqual({ kind: "visited", order: 0 });
    expect(state.get("b")).toEqual({ kind: "read", order: 2 });
    expect(state.get("c")).toEqual({ kind: "opened", order: 3 });
    expect(state.has("missing")).toBe(false);

    // Styling only: same simulation, opened node 1.5x, non-trail node dimmed.
    expect(internals.simulation).toBe(sim);
    expect(internals.simNodes.find((n) => n.id === "c")!.radius).toBeCloseTo(radiusBefore * 1.5);
    expect(internals.simNodes.find((n) => n.id === "d")!.targetAlpha).toBe(0.25);
    expect(internals.simNodes.find((n) => n.id === "a")!.targetAlpha).toBe(1);

    // Consecutive trail steps a->(missing)->b->c: b-c emphasized; a-b not
    // (missing sits between them in the sequence); c-d dimmed.
    const link = (s: string, t: string) =>
      internals.simLinks.find((l) => l.sourceId === s && l.targetId === t)!;
    expect(link("b", "c").trail).toBe(true);
    expect(link("a", "b").trail).toBe(false);
    expect(link("c", "d").trail).toBe(false);
    expect(link("c", "d").targetAlpha).toBe(0.25);
  });

  it("setTrail(null) clears trail state", () => {
    const engine = makeEngine();
    engine.setData(data());
    const internals = engine as unknown as Internals;
    const radiusBefore = internals.simNodes.find((n) => n.id === "a")!.radius;

    engine.setTrail([{ slug: "a", kind: "opened", order: 0 }]);
    expect(engine.getTrailState().size).toBe(1);

    engine.setTrail(null);
    expect(engine.getTrailState().size).toBe(0);
    expect(internals.simNodes.find((n) => n.id === "a")!.radius).toBeCloseTo(radiusBefore);
    expect(internals.simNodes.every((n) => n.targetAlpha === 1)).toBe(true);
    expect(internals.simLinks.every((l) => !l.trail && l.targetAlpha === 1)).toBe(true);
  });

  it("keeps the trail across setData and resolves it against the new nodes", () => {
    const engine = makeEngine();
    engine.setTrail([
      { slug: "a", kind: "read", order: 0 },
      { slug: "z", kind: "visited", order: 1 },
    ]);
    expect(engine.getTrailState().size).toBe(0);

    engine.setData(data());
    expect(engine.getTrailState().get("a")).toEqual({ kind: "read", order: 0 });

    engine.setData({
      nodes: [makeNode("a"), makeNode("z")],
      links: [{ source: "a", target: "z" }],
    });
    expect([...engine.getTrailState().keys()].sort()).toEqual(["a", "z"]);
    const internals = engine as unknown as Internals;
    expect(internals.simLinks[0].trail).toBe(true);
  });

  it("draws ring/fill and an order badge for opened nodes after init, and removes them on clear", async () => {
    const engine = makeEngine();
    await engine.init();
    engine.setData(data());
    engine.setTrail([
      { slug: "a", kind: "visited", order: 0 },
      { slug: "b", kind: "read", order: 1 },
      { slug: "c", kind: "opened", order: 2 },
    ]);

    type Gfx = { ops: string[] };
    type Txt = { text: string; destroyed: boolean };
    const nodes = (engine as unknown as {
      simNodes: { id: string; gfx: Gfx; orderGfx?: Txt }[];
    }).simNodes;
    const byId = (id: string) => nodes.find((n) => n.id === id)!;
    const TRAIL = 0xd97706; // light palette trail accent
    const NODE = 0x52525b;

    expect(byId("a").gfx.ops).toContain(`fill:${NODE}`);
    expect(byId("a").gfx.ops).toContain(`stroke:${TRAIL}`);
    expect(byId("b").gfx.ops).toContain(`fill:${TRAIL}`);
    expect(byId("d").gfx.ops).toEqual(["circle", `fill:${NODE}`]);
    expect(byId("c").orderGfx?.text).toBe("3");
    expect(byId("a").orderGfx).toBeUndefined();

    const badge = byId("c").orderGfx!;
    engine.setTrail(null);
    expect(badge.destroyed).toBe(true);
    expect(byId("c").orderGfx).toBeUndefined();
    expect(byId("a").gfx.ops).toEqual(["circle", `fill:${NODE}`]);
    engine.destroy();
  });
});
