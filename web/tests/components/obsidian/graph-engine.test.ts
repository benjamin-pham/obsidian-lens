/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from "vitest";
import {
  computeAnimationOrder,
  GraphEngine,
} from "@/components/obsidian/graph-engine";
import type { PreparedGraphNode } from "@/lib/obsidian/graph-filter";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";

function makeNode(id: string, degree: number): PreparedGraphNode {
  return {
    id,
    name: id,
    title: id,
    slug: id,
    tags: [],
    folder: "",
    kind: "note",
    degree,
  };
}

describe("graph-engine", () => {
  it("computes deterministic timelapse animation order from highest-degree hub outward", () => {
    const nodes = [
      makeNode("leaf", 1),
      makeNode("hub", 2),
      makeNode("mid", 2),
      makeNode("orphan", 0),
    ];
    const links = [
      { source: "hub", target: "mid" },
      { source: "mid", target: "leaf" },
    ];

    const order = computeAnimationOrder(nodes, links);
    expect(order[0]).toBe("hub");
    expect(order).toHaveLength(4);
    expect(new Set(order).size).toBe(4);
    expect(order[order.length - 1]).toBe("orphan");
  });

  it("handles destroy() before init() completes without throwing", async () => {
    const container = document.createElement("div");
    const engine = new GraphEngine(
      container,
      createDefaultGraphSettings("global"),
      false
    );
    const initPromise = engine.init();
    engine.destroy();
    await expect(initPromise).resolves.toBeUndefined();
  });
});
