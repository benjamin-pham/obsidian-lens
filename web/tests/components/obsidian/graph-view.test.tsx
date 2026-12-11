// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphEngineCallbacks } from "@/components/obsidian/graph-engine";
import { GraphView } from "@/components/obsidian/graph-view";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
import type { GraphData } from "@/lib/obsidian/types";
import { usePathMenuStore } from "@/stores/path-menu-store";
import { useAgentStore } from "@/stores/agent-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}));

let capturedCallbacks: GraphEngineCallbacks = {};
const zoomToFitMock = vi.fn();
const zoomByMock = vi.fn();
const toggleAnimateMock = vi.fn();
const setDataMock = vi.fn();
const setTrailMock = vi.fn();
const engineInstances: Array<{ setData: ReturnType<typeof vi.fn> }> = [];

vi.mock("@/components/obsidian/graph-engine", () => {
  return {
    GraphEngine: class MockGraphEngine {
      constructor(
        _container: HTMLElement,
        _settings: unknown,
        _isDark: boolean,
        callbacks: GraphEngineCallbacks = {}
      ) {
        capturedCallbacks = callbacks;
        engineInstances.push(this);
      }
      init = vi.fn().mockResolvedValue(undefined);
      resize = vi.fn();
      setData = vi.fn((...args: unknown[]) => setDataMock(...args));
      setTrail = setTrailMock;
      setDisplay = vi.fn();
      setForces = vi.fn();
      setTheme = vi.fn();
      zoomToFit = zoomToFitMock;
      zoomBy = zoomByMock;
      toggleAnimate = toggleAnimateMock;
      stopAnimate = vi.fn();
      destroy = vi.fn();
    },
  };
});

const fetchNotePreviewMock = vi.fn();
vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: (...args: unknown[]) => fetchNotePreviewMock(...args),
}));

const sampleGraph: GraphData = {
  nodes: [
    { id: "a", name: "Alpha", title: "Alpha", slug: "a", tags: ["dev"], folder: "" },
    { id: "b.canvas", name: "Board", title: "Board", slug: "b.canvas", tags: [], folder: "" },
  ],
  links: [{ source: "a", target: "b.canvas" }],
};

describe("GraphView", () => {
  beforeEach(() => {
    usePathMenuStore.getState().close();
    usePathMenuStore.getState().setTree([]);
    pushMock.mockReset();
    zoomToFitMock.mockReset();
    zoomByMock.mockReset();
    toggleAnimateMock.mockReset();
    setDataMock.mockReset();
    setTrailMock.mockReset();
    useAgentStore.setState({ trail: [] });
    engineInstances.length = 0;
    fetchNotePreviewMock.mockReset();
    capturedCallbacks = {};
    useWorkspaceStore.setState({
      globalGraphActive: true,
      searchQuery: "",
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
    });
  });

  afterEach(cleanup);

  it("opens the path menu for a graph note at client coordinates without navigating", () => {
    usePathMenuStore.getState().setTree([
      { type: "file", name: "Alpha", path: "a.md", slug: "a" },
    ]);
    render(<GraphView graph={sampleGraph} mode="global" currentSlug="a" />);
    const node = { ...sampleGraph.nodes[0], kind: "note" as const, degree: 1 };

    act(() => capturedCallbacks.onContextMenuNode!(node, 10, 20));

    expect(usePathMenuStore.getState()).toMatchObject({
      open: true, x: 10, y: 20,
      target: { kind: "file", path: "a.md", slug: "a", fileKind: "note" },
    });
    expect(pushMock).not.toHaveBeenCalled();
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);
  });

  it("declines the path menu for a note missing from the seeded tree", () => {
    usePathMenuStore.getState().close();
    usePathMenuStore.getState().setTree([
      { type: "file", name: "Alpha", path: "a.md", slug: "a" },
    ]);
    render(<GraphView graph={sampleGraph} mode="global" currentSlug="a" />);
    const node = { ...sampleGraph.nodes[0], slug: "subfolder", kind: "note" as const, degree: 1 };

    let accepted: boolean | undefined;
    act(() => { accepted = capturedCallbacks.onContextMenuNode!(node, 10, 20); });

    expect(accepted!).toBe(false);
    expect(usePathMenuStore.getState().open).toBe(false);
  });

  it("navigates on note or canvas click and searches on tag click", () => {
    render(<GraphView graph={sampleGraph} mode="global" currentSlug="a" />);

    // Regular click on note
    capturedCallbacks.onClickNode?.(
      { ...sampleGraph.nodes[0], kind: "note", degree: 1 },
      { ctrlOrMeta: false, middleButton: false }
    );
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/a");
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);

    // Click on .canvas -> navigates normally
    pushMock.mockReset();
    capturedCallbacks.onClickNode?.(
      { ...sampleGraph.nodes[1], kind: "canvas", degree: 1 },
      { ctrlOrMeta: true, middleButton: false }
    );
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/b.canvas");

    // Click on virtual tag node -> opens search, does NOT navigate or split
    pushMock.mockReset();
    capturedCallbacks.onClickNode?.(
      {
        id: "tag:dev",
        name: "#dev",
        title: "#dev",
        slug: "",
        tags: ["dev"],
        folder: "",
        kind: "tag",
        degree: 1,
      },
      { ctrlOrMeta: false, middleButton: false }
    );
    expect(useWorkspaceStore.getState().searchQuery).toBe("tag:dev");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("shows empty filter state with reset button and calls zoomToFit on toolbar click", () => {
    useWorkspaceStore.setState({
      globalGraphSettings: {
        ...createDefaultGraphSettings("global"),
        filters: {
          ...createDefaultGraphSettings("global").filters,
          searchQuery: "nonexistent-xyz",
        },
      },
    });

    render(<GraphView graph={sampleGraph} mode="global" />);
    expect(screen.getByText("No graph nodes match your filters")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(
      useWorkspaceStore.getState().globalGraphSettings.filters.searchQuery
    ).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Zoom to fit" }));
    expect(zoomToFitMock).toHaveBeenCalled();
  });

  it("portals GraphNodePreview inside [data-slot='dialog-content'] when inside a modal", () => {
    vi.useFakeTimers();
    fetchNotePreviewMock.mockResolvedValue({
      slug: "a",
      title: "Alpha",
      html: "<p>Hello</p>",
    });

    render(
      <div data-slot="dialog-content">
        <GraphView graph={sampleGraph} mode="global" currentSlug="a" />
      </div>
    );

    act(() => {
      fireEvent.keyDown(window, { key: "Control" });
      capturedCallbacks.onHoverNode?.(
        { ...sampleGraph.nodes[0], kind: "note", degree: 1 },
        { x: 100, y: 100 }
      );
      vi.advanceTimersByTime(300);
    });

    const preview = screen.getByRole("dialog", { name: "Preview of a" });
    expect(preview.closest('[data-slot="dialog-content"]')).not.toBeNull();

    vi.useRealTimers();
  });

  it("feeds graph data to the new engine after reloading a lost WebGL context", () => {
    render(<GraphView graph={sampleGraph} mode="global" currentSlug="a" />);
    expect(engineInstances).toHaveLength(1);

    act(() => {
      capturedCallbacks.onContextLost?.();
    });
    fireEvent.click(screen.getByRole("button", { name: "Reload graph" }));

    expect(engineInstances).toHaveLength(2);
    const reloaded = engineInstances[1];
    expect(reloaded.setData).toHaveBeenCalledTimes(1);
    const [data, slug] = reloaded.setData.mock.calls[0] as [{ nodes: unknown[] }, string];
    expect(data.nodes.length).toBeGreaterThan(0);
    expect(slug).toBe("a");
  });

  it("overlays the agent trail and clears it with setTrail(null)", () => {
    render(<GraphView graph={sampleGraph} mode="local" currentSlug="a" />);
    // Feature off / no trail: only the harmless clear call.
    expect(setTrailMock).toHaveBeenLastCalledWith(null);

    const trail = [{ slug: "a", kind: "read" as const, order: 0 }];
    act(() => useAgentStore.setState({ trail }));
    expect(setTrailMock).toHaveBeenLastCalledWith(trail);

    act(() => useAgentStore.setState({ trail: [] }));
    expect(setTrailMock).toHaveBeenLastCalledWith(null);
  });
});
