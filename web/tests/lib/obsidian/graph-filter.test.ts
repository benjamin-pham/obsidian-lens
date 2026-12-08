import { describe, expect, it } from "vitest";
import {
  filterGraphData,
  getLocalGraphWithDepth,
} from "@/lib/obsidian/graph-filter";
import type { GraphData } from "@/lib/obsidian/types";

function makeGraph(): GraphData {
  return {
    nodes: [
      { id: "a", name: "Alpha", title: "Alpha", slug: "a", tags: ["dev/nextjs"], folder: "" },
      { id: "b", name: "Beta", title: "Beta", slug: "b", tags: ["dev/react"], folder: "" },
      { id: "c", name: "Gamma", title: "Gamma", slug: "c", tags: ["ops"], folder: "" },
      { id: "d", name: "Delta", title: "Delta", slug: "d", tags: [], folder: "" },
      { id: "orphan", name: "Orphan", title: "Orphan", slug: "orphan", tags: ["dev"], folder: "" },
    ],
    links: [
      { source: "a", target: "b" },
      { source: "b", target: "c" },
      { source: "c", target: "d" },
    ],
  };
}

describe("graph-filter", () => {
  it("computes BFS local graph for depths 1, 2, and 3 and handles mutated { id } link objects", () => {
    const graph = makeGraph();
    expect(getLocalGraphWithDepth(graph, "a", 1).nodes.map((n) => n.id)).toEqual([
      "a",
      "b",
    ]);
    expect(getLocalGraphWithDepth(graph, "a", 2).nodes.map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(getLocalGraphWithDepth(graph, "a", 3).nodes.map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);

    const mutated = {
      nodes: graph.nodes,
      links: [{ source: { id: "a" } as unknown as string, target: { id: "b" } as unknown as string }],
    };
    expect(getLocalGraphWithDepth(mutated, "a", 1).links).toHaveLength(1);
  });

  it("filters by #tag and text, and hides orphans while always preserving currentSlug", () => {
    const graph = makeGraph();

    const byTag = filterGraphData(graph, { searchQuery: "#dev", showOrphans: true });
    expect(byTag.nodes.map((n) => n.id)).toEqual(["a", "b", "orphan"]);
    expect(byTag.links).toEqual([{ source: "a", target: "b" }]);

    const noOrphans = filterGraphData(graph, {
      searchQuery: "#dev",
      showOrphans: false,
    });
    expect(noOrphans.nodes.map((n) => n.id)).toEqual(["a", "b"]);

    const keepCurrent = filterGraphData(
      graph,
      { searchQuery: "", showOrphans: false },
      "orphan"
    );
    expect(keepCurrent.nodes.some((n) => n.id === "orphan")).toBe(true);
  });
});
