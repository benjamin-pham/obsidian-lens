/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
import {
  GLOBAL_GRAPH_TAB_SLUG,
  useWorkspaceStore,
} from "@/stores/workspace-store";

const STORAGE_KEY = "knowledge-workspace";

describe("useWorkspaceStore", () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      leftPanelTab: "files",
      rightPanelTab: "outline",
      expandedFolders: [],
      bookmarkedSlugs: [],
      openTabs: [],
      isEmptyWorkspace: false,
      historyStack: [],
      historyIndex: -1,
      readableLineLength: true,
      propertiesCollapsed: false,
      commandOpen: false,
      commandInitialQuery: "",
      searchQuery: "",
      globalGraphActive: false,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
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

  it("updates transient modal flags commandOpen and globalGraphActive", () => {
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);

    useWorkspaceStore.getState().setCommandOpen(true);
    expect(useWorkspaceStore.getState().commandOpen).toBe(true);

    useWorkspaceStore.getState().setGlobalGraphActive(true);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);

    useWorkspaceStore.getState().setCommandOpen(false);
    useWorkspaceStore.getState().setGlobalGraphActive(false);
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);
  });

  it("persists workspace preferences via partialize and excludes transient modal flags", () => {
    const partialize = useWorkspaceStore.persist.getOptions().partialize;
    expect(partialize).toBeDefined();

    useWorkspaceStore.getState().toggleLeftSidebar();
    useWorkspaceStore.getState().toggleRightSidebar();
    useWorkspaceStore.getState().setRightPanelTab("backlinks");
    useWorkspaceStore.getState().toggleFolder("Architecture");
    useWorkspaceStore.getState().setCommandOpen(true);
    useWorkspaceStore.getState().setGlobalGraphActive(true);

    const partialized = partialize!(useWorkspaceStore.getState());
    expect(partialized).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
      leftPanelTab: "files",
      rightPanelTab: "backlinks",
      expandedFolders: ["Architecture"],
      bookmarkedSlugs: [],
      openTabs: [],
      isEmptyWorkspace: false,
      readableLineLength: true,
      propertiesCollapsed: false,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
    });
    expect(partialized).not.toHaveProperty("commandOpen");
    expect(partialized).not.toHaveProperty("commandInitialQuery");
    expect(partialized).not.toHaveProperty("searchQuery");
    expect(partialized).not.toHaveProperty("historyStack");
    expect(partialized).not.toHaveProperty("historyIndex");
    expect(partialized).not.toHaveProperty("globalGraphActive");

    const raw = localStorage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!) as {
      state: Record<string, unknown>;
      version: number;
    };
    expect(parsed.state).toEqual({
      leftSidebarOpen: false,
      rightSidebarOpen: false,
      leftPanelTab: "files",
      rightPanelTab: "backlinks",
      expandedFolders: ["Architecture"],
      bookmarkedSlugs: [],
      openTabs: [],
      isEmptyWorkspace: false,
      readableLineLength: true,
      propertiesCollapsed: false,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
    });
    expect(parsed.state).not.toHaveProperty("commandOpen");
    expect(parsed.state).not.toHaveProperty("commandInitialQuery");
    expect(parsed.state).not.toHaveProperty("searchQuery");
    expect(parsed.state).not.toHaveProperty("historyStack");
    expect(parsed.state).not.toHaveProperty("historyIndex");
    expect(parsed.state).not.toHaveProperty("globalGraphActive");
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
    expect(state.globalGraphActive).toBe(false);
  });

  it("writes persisted state with schema version 1", () => {
    useWorkspaceStore.getState().toggleLeftSidebar();
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      version: number;
    };
    expect(parsed.version).toBe(1);
  });

  it("discards corrupted persisted fields instead of crashing", async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        state: {
          leftSidebarOpen: "yes",
          rightSidebarOpen: false,
          leftPanelTab: "nonsense",
          rightPanelTab: 42,
          expandedFolders: "Docs",
          bookmarkedSlugs: ["a", 3, null, "b"],
          openTabs: [
            null,
            { slug: 5 },
            { slug: "note-a", title: "Note A", pinned: true },
            { slug: "note-b" },
            { slug: GLOBAL_GRAPH_TAB_SLUG, title: "Graph", kind: "graph" },
            "garbage",
          ],
          isEmptyWorkspace: "no",
          readableLineLength: null,
          propertiesCollapsed: true,
          commandOpen: true,
          historyStack: "x",
        },
        version: 0,
      }),
    );

    await useWorkspaceStore.persist.rehydrate();

    const state = useWorkspaceStore.getState();
    expect(state.leftSidebarOpen).toBe(true);
    expect(state.rightSidebarOpen).toBe(false);
    expect(state.leftPanelTab).toBe("files");
    expect(state.rightPanelTab).toBe("outline");
    expect(state.expandedFolders).toEqual([]);
    expect(state.bookmarkedSlugs).toEqual(["a", "b"]);
    expect(state.openTabs).toEqual([
      { slug: "note-a", title: "Note A", pinned: true },
      { slug: "note-b", title: "note-b" },
    ]);
    expect(state.isEmptyWorkspace).toBe(false);
    expect(state.readableLineLength).toBe(true);
    expect(state.propertiesCollapsed).toBe(true);
    expect(state.commandOpen).toBe(false);
    expect(state.historyStack).toEqual([]);
  });

  it("ignores a persisted payload that is not an object", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state: "broken", version: 0 }));
    await useWorkspaceStore.persist.rehydrate();
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useWorkspaceStore.getState().leftPanelTab).toBe("files");
  });

  it("supports SSR/Node environments when window is undefined", async () => {
    vi.resetModules();
    vi.stubGlobal("window", undefined);
    try {
      const { useWorkspaceStore: ssrStore } = await import("@/stores/workspace-store");
      expect(ssrStore.getState().leftSidebarOpen).toBe(true);
      ssrStore.getState().toggleLeftSidebar();
      expect(ssrStore.getState().leftSidebarOpen).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens QuickSwitcher with initial query and clears it when closed", () => {
    useWorkspaceStore.getState().openQuickSwitcherWithQuery("#dev");
    expect(useWorkspaceStore.getState().commandOpen).toBe(true);
    expect(useWorkspaceStore.getState().commandInitialQuery).toBe("#dev");

    useWorkspaceStore.getState().setCommandOpen(false);
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);
    expect(useWorkspaceStore.getState().commandInitialQuery).toBe("");
  });

  it("expands a nested folder along with all ancestor folders without duplicates", () => {
    useWorkspaceStore.getState().expandFolder("projects");
    useWorkspaceStore.getState().expandFolder("projects/web/notes");

    expect(useWorkspaceStore.getState().expandedFolders).toEqual([
      "projects",
      "projects/web",
      "projects/web/notes",
    ]);
  });

  it("toggles readableLineLength, propertiesCollapsed, and sets leftSidebarOpen", () => {
    expect(useWorkspaceStore.getState().readableLineLength).toBe(true);
    expect(useWorkspaceStore.getState().propertiesCollapsed).toBe(false);

    useWorkspaceStore.getState().toggleReadableLineLength();
    useWorkspaceStore.getState().togglePropertiesCollapsed();
    useWorkspaceStore.getState().setLeftSidebarOpen(false);

    expect(useWorkspaceStore.getState().readableLineLength).toBe(false);
    expect(useWorkspaceStore.getState().propertiesCollapsed).toBe(true);
    expect(useWorkspaceStore.getState().leftSidebarOpen).toBe(false);
  });

  it("supports leftPanelTab, 5 rightPanelTab values, toggleBookmark, and openSearchWithQuery", () => {
    useWorkspaceStore.getState().setLeftPanelTab("bookmarks");
    expect(useWorkspaceStore.getState().leftPanelTab).toBe("bookmarks");

    useWorkspaceStore.getState().setRightPanelTab("outgoing");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("outgoing");
    useWorkspaceStore.getState().setRightPanelTab("tags");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("tags");

    useWorkspaceStore.getState().toggleBookmark("alpha");
    useWorkspaceStore.getState().toggleBookmark("beta");
    expect(useWorkspaceStore.getState().bookmarkedSlugs).toEqual(["alpha", "beta"]);
    useWorkspaceStore.getState().toggleBookmark("alpha");
    expect(useWorkspaceStore.getState().bookmarkedSlugs).toEqual(["beta"]);

    useWorkspaceStore.getState().setLeftSidebarOpen(false);
    useWorkspaceStore.getState().openSearchWithQuery("tag:#dev");
    expect(useWorkspaceStore.getState().leftSidebarOpen).toBe(true);
    expect(useWorkspaceStore.getState().leftPanelTab).toBe("search");
    expect(useWorkspaceStore.getState().searchQuery).toBe("tag:#dev");
  });

  it("manages openTabs (max 20 with unpinned eviction), pinning, closeTab, closeOtherTabs, and history", () => {
    const store = useWorkspaceStore.getState();
    store.syncActiveNote("a", "Note A");
    store.syncActiveNote("b", "Note B");
    store.syncActiveNote("c", "Note C");

    expect(useWorkspaceStore.getState().openTabs.map((t) => t.slug)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(useWorkspaceStore.getState().historyStack).toEqual(["a", "b", "c"]);
    expect(useWorkspaceStore.getState().historyIndex).toBe(2);

    // Back / Forward preserves forward stack when syncActiveNote fires
    expect(useWorkspaceStore.getState().goBack()).toBe("b");
    useWorkspaceStore.getState().syncActiveNote("b", "Note B");
    expect(useWorkspaceStore.getState().historyStack).toEqual(["a", "b", "c"]);
    expect(useWorkspaceStore.getState().historyIndex).toBe(1);
    expect(useWorkspaceStore.getState().goForward()).toBe("c");

    // Navigating to a new note mid-history truncates forward entries
    useWorkspaceStore.getState().goBack();
    useWorkspaceStore.getState().syncActiveNote("d", "Note D");
    expect(useWorkspaceStore.getState().historyStack).toEqual(["a", "b", "d"]);

    // Pin moves tab to front and protects from closeTab
    useWorkspaceStore.getState().togglePinTab("c");
    expect(useWorkspaceStore.getState().openTabs[0]).toEqual({
      slug: "c",
      title: "Note C",
      pinned: true,
    });
    expect(useWorkspaceStore.getState().closeTab("c", "c")).toBeNull();
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.slug === "c")).toBe(
      true
    );

    // Closing active tab returns right neighbor (or left if last)
    expect(useWorkspaceStore.getState().closeTab("b", "b")).toBe("d");
    useWorkspaceStore.getState().closeOtherTabs("a");
    expect(useWorkspaceStore.getState().openTabs.map((t) => t.slug)).toEqual([
      "c",
      "a",
    ]);

    // Exceeding 20 tabs evicts oldest unpinned tab
    for (let i = 1; i <= 21; i++) {
      useWorkspaceStore.getState().syncActiveNote(`n-${i}`, `N ${i}`);
    }
    const slugs = useWorkspaceStore.getState().openTabs.map((t) => t.slug);
    expect(slugs).toHaveLength(20);
    expect(slugs).toContain("c"); // pinned preserved
    expect(slugs).not.toContain("a"); // oldest unpinned evicted
  });

  it("manages Global Graph modal state without adding a tab and keeps separate global/local settings", () => {
    const store = useWorkspaceStore.getState();
    store.syncActiveNote("a", "Alpha");
    store.openGlobalGraphTab();

    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "a", title: "Alpha" },
    ]);

    // Opening a note closes the Global Graph modal
    useWorkspaceStore.getState().syncActiveNote("b", "Beta");
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "a", title: "Alpha" },
      { slug: "b", title: "Beta" },
    ]);

    useWorkspaceStore.getState().setGlobalGraphActive(true);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);
    useWorkspaceStore.getState().setGlobalGraphActive(false);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);

    // Independent global/local settings updates & resets
    useWorkspaceStore.getState().updateGraphSettings("global", (prev) => ({
      ...prev,
      display: { ...prev.display, showArrows: true },
    }));
    expect(useWorkspaceStore.getState().globalGraphSettings.display.showArrows).toBe(true);
    expect(useWorkspaceStore.getState().localGraphSettings.display.showArrows).toBe(false);

    useWorkspaceStore.getState().resetGraphSettings("global");
    expect(useWorkspaceStore.getState().globalGraphSettings.display.showArrows).toBe(false);
  });

  it("clears openTabs and globalGraphActive when closing the last unpinned tab", () => {
    useWorkspaceStore.setState({
      openTabs: [{ slug: "alpha", title: "Alpha" }],
      globalGraphActive: true,
    });

    const next = useWorkspaceStore.getState().closeTab("alpha", "alpha");
    expect(next).toBeNull();
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);
    expect(useWorkspaceStore.getState().isEmptyWorkspace).toBe(true);
  });

  it("does not close a pinned tab even when it is the last tab", () => {
    useWorkspaceStore.setState({
      openTabs: [{ slug: "alpha", title: "Alpha", pinned: true }],
    });

    const next = useWorkspaceStore.getState().closeTab("alpha", "alpha");
    expect(next).toBeNull();
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(1);
  });

  it("re-opens a tab via syncActiveNote after all tabs were closed", () => {
    useWorkspaceStore.setState({ openTabs: [], isEmptyWorkspace: true });
    useWorkspaceStore.getState().syncActiveNote("alpha", "Alpha");
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "alpha", title: "Alpha" },
    ]);
    expect(useWorkspaceStore.getState().isEmptyWorkspace).toBe(false);
  });

  it("updates activeNoteContext without persisting it to localStorage", () => {
    useWorkspaceStore.getState().setActiveNoteContext({
      currentNote: {
        slug: "alpha",
        filePath: "alpha.md",
        title: "Alpha",
        tags: [],
        aliases: [],
        rawContent: "",
        excerpt: "",
        frontmatter: {},
        wordCount: 42,
        charCount: 200,
      },
      headings: [],
      backlinks: [],
      unlinkedMentions: [],
      outgoingLinks: [],
    });

    expect(useWorkspaceStore.getState().activeNoteContext.currentNote?.slug).toBe("alpha");
    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as {
      state?: Record<string, unknown>;
    };
    expect(persisted.state?.activeNoteContext).toBeUndefined();
  });
});
