/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphEngineCallbacks } from "@/components/obsidian/graph-engine";
import { GraphView } from "@/components/obsidian/graph-view";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
import type { GraphData } from "@/lib/obsidian/types";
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
      }
      init = vi.fn().mockResolvedValue(undefined);
      resize = vi.fn();
      setData = setDataMock;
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
    pushMock.mockReset();
    zoomToFitMock.mockReset();
    zoomByMock.mockReset();
    toggleAnimateMock.mockReset();
    setDataMock.mockReset();
    fetchNotePreviewMock.mockReset();
    capturedCallbacks = {};
    useWorkspaceStore.setState({
      globalGraphActive: true,
      splitNoteSlug: null,
      searchQuery: "",
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
    });
  });

  afterEach(cleanup);

  it("navigates on note click, opens split pane on Ctrl+Click for notes only, and searches on tag click", () => {
    render(<GraphView graph={sampleGraph} mode="global" currentSlug="a" />);

    // Regular click on note
    capturedCallbacks.onClickNode?.(
      { ...sampleGraph.nodes[0], kind: "note", degree: 1 },
      { ctrlOrMeta: false, middleButton: false }
    );
    expect(pushMock).toHaveBeenCalledWith("/notes/a");
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);

    // Ctrl+Click on note -> split pane, no navigation
    pushMock.mockReset();
    capturedCallbacks.onClickNode?.(
      { ...sampleGraph.nodes[0], kind: "note", degree: 1 },
      { ctrlOrMeta: true, middleButton: false }
    );
    expect(useWorkspaceStore.getState().splitNoteSlug).toBe("a");
    expect(pushMock).not.toHaveBeenCalled();

    // Ctrl+Click on .canvas -> navigates normally, does NOT call openSplitNote
    useWorkspaceStore.setState({ splitNoteSlug: null });
    capturedCallbacks.onClickNode?.(
      { ...sampleGraph.nodes[1], kind: "canvas", degree: 1 },
      { ctrlOrMeta: true, middleButton: false }
    );
    expect(useWorkspaceStore.getState().splitNoteSlug).toBeNull();
    expect(pushMock).toHaveBeenCalledWith("/notes/b.canvas");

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
    expect(useWorkspaceStore.getState().searchQuery).toBe("#dev");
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
});
