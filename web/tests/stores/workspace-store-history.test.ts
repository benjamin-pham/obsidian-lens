/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createDefaultGraphSettings } from "@/lib/obsidian/graph-settings";
import {
  EMPTY_ACTIVE_NOTE_CONTEXT,
  HISTORY_TAB_SLUG,
  useWorkspaceStore,
} from "@/stores/workspace-store";

describe("useWorkspaceStore history state", () => {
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
      historyViewActive: false,
      historyTarget: null,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
      currentVault: null,
      vaultSnapshots: {},
      activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
    });
  });

  it("openHistoryTab sets historyViewActive, clears globalGraphActive, sets historyTarget, and adds __history__ tab once", () => {
    const store = useWorkspaceStore.getState();
    store.openGlobalGraphTab();
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);

    const target = {
      scope: "file" as const,
      filePath: "a.md",
      commitSha: "1234567",
    };
    store.openHistoryTab(target);

    const state = useWorkspaceStore.getState();
    expect(state.historyViewActive).toBe(true);
    expect(state.globalGraphActive).toBe(false);
    expect(state.historyTarget).toEqual(target);
    expect(state.openTabs).toEqual([
      { slug: HISTORY_TAB_SLUG, title: "History", kind: "history" },
    ]);

    // Calling again updates target without duplicating the __history__ tab
    const nextTarget = { scope: "vault" as const, commitSha: "abcdef0" };
    state.openHistoryTab(nextTarget);
    const updated = useWorkspaceStore.getState();
    expect(updated.historyTarget).toEqual(nextTarget);
    expect(
      updated.openTabs.filter((t) => t.slug === HISTORY_TAB_SLUG),
    ).toHaveLength(1);
  });

  it("openGlobalGraphTab sets historyViewActive to false", () => {
    const store = useWorkspaceStore.getState();
    store.openHistoryTab({ scope: "vault" });
    expect(useWorkspaceStore.getState().historyViewActive).toBe(true);

    store.openGlobalGraphTab();
    const state = useWorkspaceStore.getState();
    expect(state.globalGraphActive).toBe(true);
    expect(state.historyViewActive).toBe(false);
  });

  it("syncActiveNote sets historyViewActive to false", () => {
    const store = useWorkspaceStore.getState();
    store.openHistoryTab({ scope: "file", filePath: "a.md" });
    expect(useWorkspaceStore.getState().historyViewActive).toBe(true);

    store.syncActiveNote("other", "Other");
    const state = useWorkspaceStore.getState();
    expect(state.historyViewActive).toBe(false);
  });

  it("closeHistoryTab removes __history__ tab, sets historyViewActive false, and clears historyTarget", () => {
    const store = useWorkspaceStore.getState();
    store.syncActiveNote("note-a", "Note A");
    store.openHistoryTab({
      scope: "file",
      filePath: "note-a.md",
      commitSha: "1234567",
    });

    store.closeHistoryTab();
    const state = useWorkspaceStore.getState();
    expect(state.openTabs).toEqual([{ slug: "note-a", title: "Note A" }]);
    expect(state.historyViewActive).toBe(false);
    expect(state.historyTarget).toBeNull();
  });

  it("switchVault resets historyViewActive and historyTarget", () => {
    const store = useWorkspaceStore.getState();
    store.switchVault("vault-a");
    store.openHistoryTab({
      scope: "file",
      filePath: "a.md",
      commitSha: "1234567",
    });

    store.switchVault("other-vault");
    const state = useWorkspaceStore.getState();
    expect(state.currentVault).toBe("other-vault");
    expect(state.historyViewActive).toBe(false);
    expect(state.historyTarget).toBeNull();
  });

  it("supports setHistoryViewActive and 'history' as a RightPanelTab without persisting transient history state", () => {
    const store = useWorkspaceStore.getState();
    store.setRightPanelTab("history");
    expect(useWorkspaceStore.getState().rightPanelTab).toBe("history");

    store.openHistoryTab({ scope: "vault" });
    store.setHistoryViewActive(false);
    expect(useWorkspaceStore.getState().historyViewActive).toBe(false);
    store.setHistoryViewActive(true);
    expect(useWorkspaceStore.getState().historyViewActive).toBe(true);

    const partialize = useWorkspaceStore.persist.getOptions().partialize;
    const partialized = partialize!(useWorkspaceStore.getState()) as {
      openTabs: Array<{ slug: string }>;
    };
    expect(partialized).not.toHaveProperty("historyViewActive");
    expect(partialized).not.toHaveProperty("historyTarget");
    expect(
      partialized.openTabs.some((t) => t.slug === HISTORY_TAB_SLUG),
    ).toBe(false);
  });
});
