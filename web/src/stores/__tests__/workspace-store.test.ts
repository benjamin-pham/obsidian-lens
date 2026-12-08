/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore } from "../workspace-store";

const STORAGE_KEY = "brainspace-workspace";

describe("useWorkspaceStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      rightPanelTab: "outline",
      expandedFolders: [],
      commandOpen: false,
      globalGraphOpen: false,
    });
  });

  it("toggles left and right sidebars", () => {
    const initialLeft = useWorkspaceStore.getState().leftSidebarOpen;
    const initialRight = useWorkspaceStore.getState().rightSidebarOpen;

    useWorkspaceStore.getState().toggleLeftSidebar();
    expect(useWorkspaceStore.getState().leftSidebarOpen).toBe(!initialLeft);

    useWorkspaceStore.getState().toggleLeftSidebar();
    expect(useWorkspaceStore.getState().leftSidebarOpen).toBe(initialLeft);

    useWorkspaceStore.getState().toggleRightSidebar();
    expect(useWorkspaceStore.getState().rightSidebarOpen).toBe(!initialRight);

    useWorkspaceStore.getState().toggleRightSidebar();
    expect(useWorkspaceStore.getState().rightSidebarOpen).toBe(initialRight);
  });

  it("switches rightPanelTab between outline, graph, and backlinks", () => {
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("outline");

    useWorkspaceStore.getState().setRightPanelTab("graph");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("graph");

    useWorkspaceStore.getState().setRightPanelTab("backlinks");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("backlinks");

    useWorkspaceStore.getState().setRightPanelTab("outline");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("outline");
  });

  it("adds and removes paths in expandedFolders via toggleFolder", () => {
    expect(useWorkspaceStore.getState().expandedFolders).toEqual([]);

    useWorkspaceStore.getState().toggleFolder("Projects");
    expect(useWorkspaceStore.getState().expandedFolders).toEqual(["Projects"]);

    useWorkspaceStore.getState().toggleFolder("Notes/Daily");
    expect(useWorkspaceStore.getState().expandedFolders).toEqual([
      "Projects",
      "Notes/Daily",
    ]);

    useWorkspaceStore.getState().toggleFolder("Projects");
    expect(useWorkspaceStore.getState().expandedFolders).toEqual([
      "Notes/Daily",
    ]);

    useWorkspaceStore.getState().toggleFolder("Notes/Daily");
    expect(useWorkspaceStore.getState().expandedFolders).toEqual([]);
  });

  it("updates transient modal flags commandOpen and globalGraphOpen", () => {
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);
    expect(useWorkspaceStore.getState().globalGraphOpen).toBe(false);

    useWorkspaceStore.getState().setCommandOpen(true);
    expect(useWorkspaceStore.getState().commandOpen).toBe(true);

    useWorkspaceStore.getState().setGlobalGraphOpen(true);
    expect(useWorkspaceStore.getState().globalGraphOpen).toBe(true);

    useWorkspaceStore.getState().setCommandOpen(false);
    useWorkspaceStore.getState().setGlobalGraphOpen(false);
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);
    expect(useWorkspaceStore.getState().globalGraphOpen).toBe(false);
  });

  it("persists workspace preferences via partialize and excludes transient modal flags", () => {
    const partialize = useWorkspaceStore.persist.getOptions().partialize;
    expect(partialize).toBeDefined();

    useWorkspaceStore.getState().toggleLeftSidebar();
    useWorkspaceStore.getState().toggleRightSidebar();
    useWorkspaceStore.getState().setRightPanelTab("backlinks");
    useWorkspaceStore.getState().toggleFolder("Architecture");
    useWorkspaceStore.getState().setCommandOpen(true);
    useWorkspaceStore.getState().setGlobalGraphOpen(true);

    const partialized = partialize!(useWorkspaceStore.getState());
    expect(partialized).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
      rightPanelTab: "backlinks",
      expandedFolders: ["Architecture"],
    });
    expect(partialized).not.toHaveProperty("commandOpen");
    expect(partialized).not.toHaveProperty("globalGraphOpen");

    const raw = localStorage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as {
      state: Record<string, unknown>;
      version: number;
    };
    expect(parsed.state).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
      rightPanelTab: "backlinks",
      expandedFolders: ["Architecture"],
    });
    expect(parsed.state).not.toHaveProperty("commandOpen");
    expect(parsed.state).not.toHaveProperty("globalGraphOpen");
  });

  it("rehydrates persisted state from localStorage while keeping modal flags false", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          leftSidebarOpen: false,
          rightSidebarOpen: true,
          rightPanelTab: "graph",
          expandedFolders: ["Docs", "Docs/API"],
        },
        version: 0,
      }),
    );

    await useWorkspaceStore.persist.rehydrate();

    const state = useWorkspaceStore.getState();
    expect(state.leftSidebarOpen).toBe(false);
    expect(state.rightSidebarOpen).toBe(true);
    expect(state.rightPanelTab).toBe("graph");
    expect(state.expandedFolders).toEqual(["Docs", "Docs/API"]);
    expect(state.commandOpen).toBe(false);
    expect(state.globalGraphOpen).toBe(false);
  });

  it("supports SSR/Node environments when window is undefined", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    try {
      const { useWorkspaceStore: ssrStore } = await import("../workspace-store");
      expect(ssrStore.getState().leftSidebarOpen).toBe(true);
      ssrStore.getState().toggleLeftSidebar();
      expect(ssrStore.getState().leftSidebarOpen).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
