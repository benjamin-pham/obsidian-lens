import { describe, expect, it } from "vitest";
import {
  filterGraphData,
  getLocalGraphWithDepth,
  matchesGraphQuery,
  prepareGraphData,
} from "@/lib/obsidian/graph-filter";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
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

  it("matches Obsidian query operators (#tag, tag:, path:, file:, negation, and quotes)", () => {
    const note = {
      id: "Daily Notes/2026",
      name: "2026",
      title: "2026 Plan",
      slug: "Daily Notes/2026",
      tags: ["dev/nextjs", "work"],
      folder: "Daily Notes",
    };
    const archived = {
      id: "archive/old",
      name: "old",
      title: "Old Note",
      slug: "archive/old",
      tags: ["draft"],
      folder: "archive",
    };

    expect(matchesGraphQuery(note, "#dev")).toBe(true);
    expect(matchesGraphQuery(note, "tag:dev/nextjs")).toBe(true);
    expect(matchesGraphQuery(note, 'path:"Daily Notes" file:Plan')).toBe(true);
    expect(matchesGraphQuery(note, "-path:archive -#draft")).toBe(true);
    expect(matchesGraphQuery(archived, "-path:archive")).toBe(false);
    expect(matchesGraphQuery(archived, "-#draft")).toBe(false);
    expect(() => matchesGraphQuery(note, 'path:"unclosed')).not.toThrow();
  });

  it("filters local graph by incoming and outgoing direction", () => {
    const graph: GraphData = {
      nodes: [
        { id: "in", name: "In", title: "In", slug: "in", tags: [], folder: "" },
        { id: "center", name: "Center", title: "Center", slug: "center", tags: [], folder: "" },
        { id: "out", name: "Out", title: "Out", slug: "out", tags: [], folder: "" },
      ],
      links: [
        { source: "in", target: "center" },
        { source: "center", target: "out" },
      ],
    };

    const incomingOnly = getLocalGraphWithDepth(graph, "center", 1, {
      showIncoming: true,
      showOutgoing: false,
    });
    expect(incomingOnly.nodes.map((n) => n.id)).toEqual(["in", "center"]);

    const outgoingOnly = getLocalGraphWithDepth(graph, "center", 1, {
      showIncoming: false,
      showOutgoing: true,
    });
    expect(outgoingOnly.nodes.map((n) => n.id)).toEqual(["center", "out"]);

    const neither = getLocalGraphWithDepth(graph, "center", 1, {
      showIncoming: false,
      showOutgoing: false,
    });
    expect(neither.nodes.map((n) => n.id)).toEqual(["center"]);
    expect(neither.links).toEqual([]);
  });

  it("prepares graph data with canvas/tag nodes, degrees, and first-match color groups", () => {
    const graph: GraphData = {
      nodes: [
        { id: "a", name: "Alpha", title: "Alpha", slug: "a", tags: ["dev/react"], folder: "proj" },
        { id: "b.canvas", name: "Board", title: "Board", slug: "b.canvas", tags: [], folder: "proj" },
      ],
      links: [{ source: "a", target: "b.canvas" }],
    };

    const settings = createDefaultGraphSettings("global");
    settings.filters.showTags = true;
    settings.groups = [
      { id: "g1", query: "path:proj", color: "#111111" },
      { id: "g2", query: "#dev", color: "#222222" },
    ];

    const prepared = prepareGraphData(graph, settings, "global");
    const alpha = prepared.nodes.find((n) => n.id === "a");
    const canvas = prepared.nodes.find((n) => n.id === "b.canvas");
    const tagNode = prepared.nodes.find((n) => n.id === "tag:dev/react");

    expect(alpha?.kind).toBe("note");
    expect(alpha?.degree).toBe(2);
    expect(alpha?.groupColor).toBe("#111111");
    expect(canvas?.kind).toBe("canvas");
    expect(canvas?.degree).toBe(1);
    expect(tagNode?.kind).toBe("tag");
    expect(tagNode?.title).toBe("#dev/react");
    expect(tagNode?.degree).toBe(1);
  });
});
