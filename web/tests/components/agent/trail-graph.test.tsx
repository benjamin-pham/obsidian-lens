// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const engineCalls = vi.hoisted(() => ({
  setData: vi.fn(),
  setTrail: vi.fn(),
  destroy: vi.fn(),
}));
vi.mock("@/components/obsidian/graph-engine", () => ({
  GraphEngine: class {
    init = () => Promise.resolve();
    setData = engineCalls.setData;
    setTrail = engineCalls.setTrail;
    setTheme = () => {};
    zoomToFit = () => {};
    resize = () => {};
    destroy = engineCalls.destroy;
  },
}));

import { TrailGraph, trailSubgraph } from "@/components/agent/trail-graph";
import { VaultProvider } from "@/components/obsidian/vault-context";
import type { TrailStep } from "@/lib/agent/ag-ui";
import type { GraphData } from "@/lib/obsidian/types";
import { useAgentStore } from "@/stores/agent-store";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function node(id: string) {
  return { id, name: id, title: id, slug: id, tags: [], folder: "" };
}

const GRAPH: GraphData = {
  nodes: ["a", "b", "c", "d", "e", "f"].map(node),
  links: [
    { source: "a", target: "b" },
    { source: "b", target: "c" },
    { source: "c", target: "d" },
    { source: "d", target: "e" },
    { source: "e", target: "f" },
  ],
};

const TRAIL: TrailStep[] = [
  { slug: "a", kind: "visited", order: 0 },
  { slug: "b", kind: "read", order: 1 },
  { slug: "e", kind: "visited", order: 2 },
];

describe("trailSubgraph", () => {
  it("trailSubgraph returns trail nodes plus 1-hop neighbors and only links among them", () => {
    const sub = trailSubgraph(GRAPH, [
      { slug: "a", kind: "visited", order: 0 },
      { slug: "missing", kind: "read", order: 1 },
    ]);
    expect(sub.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(sub.links).toEqual([{ source: "a", target: "b" }]);

    const sub2 = trailSubgraph(GRAPH, [{ slug: "c", kind: "read", order: 0 }]);
    expect(sub2.nodes.map((n) => n.id).sort()).toEqual(["b", "c", "d"]);
    expect(sub2.links).toEqual([
      { source: "b", target: "c" },
      { source: "c", target: "d" },
    ]);

    expect(trailSubgraph(GRAPH, [])).toEqual({ nodes: [], links: [] });
  });
});

describe("TrailGraph", () => {
  beforeEach(() => {
    engineCalls.setData.mockClear();
    engineCalls.setTrail.mockClear();
    engineCalls.destroy.mockClear();
    useAgentStore.setState({ trail: [] });
  });
  afterEach(() => {
    cleanup();
    useAgentStore.setState({ trail: [] });
  });

  function renderGraph() {
    return render(
      <VaultProvider vault="demo" vaults={[]}>
        <TrailGraph graph={GRAPH} />
      </VaultProvider>,
    );
  }

  it("TrailGraph header shows 'Đường đi (3 note · 1 đã đọc)' and is hidden when trail is empty", () => {
    const { container } = renderGraph();
    expect(container.innerHTML).toBe("");

    act(() => useAgentStore.setState({ trail: TRAIL }));
    expect(screen.getByText("Đường đi (3 note · 1 đã đọc)")).toBeTruthy();
    expect(screen.getByTestId("trail-mini-graph")).toBeTruthy();
    expect(engineCalls.setTrail).toHaveBeenLastCalledWith(TRAIL);
    const data = engineCalls.setData.mock.calls.at(-1)![0] as GraphData;
    expect(data.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);

    // Collapsible: the trigger hides the mini-graph.
    fireEvent.click(screen.getByText("Đường đi (3 note · 1 đã đọc)"));
    expect(screen.queryByTestId("trail-mini-graph")).toBeNull();

    act(() => useAgentStore.setState({ trail: [] }));
    expect(container.innerHTML).toBe("");
  });

  it("a kind upgrade restyles via setTrail without feeding new data", () => {
    renderGraph();
    act(() => useAgentStore.setState({ trail: TRAIL }));
    const dataCalls = engineCalls.setData.mock.calls.length;
    const upgraded: TrailStep[] = [TRAIL[0], { ...TRAIL[1], kind: "opened" }, TRAIL[2]];
    act(() => useAgentStore.setState({ trail: upgraded }));
    expect(engineCalls.setData.mock.calls.length).toBe(dataCalls);
    expect(engineCalls.setTrail).toHaveBeenLastCalledWith(upgraded);
    expect(screen.getByText("Đường đi (3 note · 1 đã đọc)")).toBeTruthy();
  });
});
