// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const engineCalls = vi.hoisted(() => ({
  setData: vi.fn(),
  setTrail: vi.fn(),
  destroy: vi.fn(),
  onClickNode: null as null | ((node: { kind?: string; slug?: string }) => void),
}));
vi.mock("@/components/obsidian/graph-engine", () => ({
  GraphEngine: class {
    constructor(_host: unknown, _settings: unknown, _dark: unknown, opts: { onClickNode: (n: unknown) => void }) {
      engineCalls.onClickNode = opts.onClickNode;
    }
    init = () => Promise.resolve();
    setData = engineCalls.setData;
    setTrail = engineCalls.setTrail;
    setTheme = () => {};
    zoomToFit = () => {};
    resize = () => {};
    destroy = engineCalls.destroy;
  },
}));

import { TrailGraphDialog, trailSubgraph } from "@/components/agent/trail-graph";
import { VaultProvider } from "@/components/obsidian/vault-context";
import type { TrailStep } from "@/lib/agent/ag-ui";
import type { GraphData } from "@/lib/obsidian/types";
import { useAgentStore } from "@/stores/agent-store";

if (typeof Element.prototype.getAnimations === "undefined") {
  Element.prototype.getAnimations = () => [];
}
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

describe("TrailGraphDialog", () => {
  beforeEach(() => {
    engineCalls.setData.mockClear();
    engineCalls.setTrail.mockClear();
    push.mockReset();
    useAgentStore.setState({ trail: [] });
  });
  afterEach(() => {
    cleanup();
    useAgentStore.setState({ trail: [] });
  });

  function renderDialog(open: boolean, onOpenChange = vi.fn()) {
    const container = document.createElement("div");
    container.setAttribute("data-testid", "panel");
    document.body.appendChild(container);
    const utils = render(
      <VaultProvider vault="demo" vaults={[]}>
        <TrailGraphDialog vault="demo" graph={GRAPH} open={open} onOpenChange={onOpenChange} container={container} />
      </VaultProvider>,
    );
    return { ...utils, container, onOpenChange };
  }

  it("renders nothing while closed", () => {
    act(() => useAgentStore.setState({ trail: TRAIL }));
    renderDialog(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens inside the given container with the trail header and graph", () => {
    act(() => useAgentStore.setState({ trail: TRAIL }));
    const { container } = renderDialog(true);
    const dialog = screen.getByRole("dialog", { name: "Đường đi (3 note · 1 đã đọc)" });
    expect(container.contains(dialog)).toBe(true);
    expect(screen.getByTestId("trail-mini-graph")).toBeTruthy();
    expect(engineCalls.setTrail).toHaveBeenLastCalledWith(TRAIL);
    const data = engineCalls.setData.mock.calls.at(-1)![0] as GraphData;
    expect(data.nodes.map((n) => n.id).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("Escape asks to close", () => {
    act(() => useAgentStore.setState({ trail: TRAIL }));
    const { onOpenChange } = renderDialog(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });

  it("clicking a node opens the note and closes the dialog", () => {
    act(() => useAgentStore.setState({ trail: TRAIL }));
    const { onOpenChange } = renderDialog(true);
    act(() => engineCalls.onClickNode!({ kind: "note", slug: "b" }));
    expect(push).toHaveBeenCalledWith("/v/demo/notes/b");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("a kind upgrade restyles via setTrail without feeding new data", () => {
    act(() => useAgentStore.setState({ trail: TRAIL }));
    renderDialog(true);
    const dataCalls = engineCalls.setData.mock.calls.length;
    const upgraded: TrailStep[] = [TRAIL[0], { ...TRAIL[1], kind: "opened" }, TRAIL[2]];
    act(() => useAgentStore.setState({ trail: upgraded }));
    expect(engineCalls.setData.mock.calls.length).toBe(dataCalls);
    expect(engineCalls.setTrail).toHaveBeenLastCalledWith(upgraded);
  });
});
