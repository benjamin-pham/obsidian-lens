"use client";

import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";

export type LeftPanelTab = "files" | "search" | "bookmarks";
export type RightPanelTab =
  | "outline"
  | "graph"
  | "backlinks"
  | "outgoing"
  | "tags";

export interface WorkspaceState {
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  leftPanelTab: LeftPanelTab;
  rightPanelTab: RightPanelTab;
  expandedFolders: string[];
  bookmarkedSlugs: string[];
  readableLineLength: boolean;
  propertiesCollapsed: boolean;
  commandOpen: boolean;
  commandInitialQuery: string;
  searchQuery: string;
  searchOpenNonce: number;
  globalGraphOpen: boolean;
  toggleLeftSidebar: () => void;
  setLeftSidebarOpen: (open: boolean) => void;
  toggleRightSidebar: () => void;
  setLeftPanelTab: (tab: LeftPanelTab) => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  toggleFolder: (path: string) => void;
  expandFolder: (folderPath: string) => void;
  toggleBookmark: (slug: string) => void;
  toggleReadableLineLength: () => void;
  togglePropertiesCollapsed: () => void;
  setCommandOpen: (open: boolean) => void;
  openQuickSwitcherWithQuery: (query: string) => void;
  setSearchQuery: (query: string) => void;
  openSearchWithQuery: (query: string) => void;
  setGlobalGraphOpen: (open: boolean) => void;
}

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

/**
 * Global Obsidian workspace UI state persisted to localStorage (excluding transient modals).
 */
export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      leftPanelTab: "files",
      rightPanelTab: "outline",
      expandedFolders: [],
      bookmarkedSlugs: [],
      readableLineLength: true,
      propertiesCollapsed: false,
      commandOpen: false,
      commandInitialQuery: "",
      searchQuery: "",
      searchOpenNonce: 0,
      globalGraphOpen: false,
      toggleLeftSidebar: () =>
        set((state) => ({ leftSidebarOpen: !state.leftSidebarOpen })),
      setLeftSidebarOpen: (open) => set({ leftSidebarOpen: open }),
      toggleRightSidebar: () =>
        set((state) => ({ rightSidebarOpen: !state.rightSidebarOpen })),
      setLeftPanelTab: (tab) => set({ leftPanelTab: tab }),
      setRightPanelTab: (tab) => set({ rightPanelTab: tab }),
      toggleFolder: (path) =>
        set((state) => ({
          expandedFolders: state.expandedFolders.includes(path)
            ? state.expandedFolders.filter((p) => p !== path)
            : [...state.expandedFolders, path],
        })),
      expandFolder: (folderPath) =>
        set((state) => {
          const segments = folderPath.split("/").filter(Boolean);
          if (segments.length === 0) return state;
          const next = new Set(state.expandedFolders);
          let current = "";
          for (const seg of segments) {
            current = current ? `${current}/${seg}` : seg;
            next.add(current);
          }
          return { expandedFolders: Array.from(next) };
        }),
      toggleBookmark: (slug) =>
        set((state) => ({
          bookmarkedSlugs: state.bookmarkedSlugs.includes(slug)
            ? state.bookmarkedSlugs.filter((s) => s !== slug)
            : [...state.bookmarkedSlugs, slug],
        })),
      toggleReadableLineLength: () =>
        set((state) => ({ readableLineLength: !state.readableLineLength })),
      togglePropertiesCollapsed: () =>
        set((state) => ({ propertiesCollapsed: !state.propertiesCollapsed })),
      setCommandOpen: (open) =>
        set((state) => ({
          commandOpen: open,
          commandInitialQuery: open ? state.commandInitialQuery : "",
        })),
      openQuickSwitcherWithQuery: (query) =>
        set({ commandOpen: true, commandInitialQuery: query }),
      setSearchQuery: (query) => set({ searchQuery: query }),
      openSearchWithQuery: (query) =>
        set((state) => ({
          leftSidebarOpen: true,
          leftPanelTab: "search",
          searchQuery: query,
          searchOpenNonce: state.searchOpenNonce + 1,
        })),
      setGlobalGraphOpen: (open) => set({ globalGraphOpen: open }),
    }),
    {
      name: "brainspace-workspace",
      storage: createJSONStorage(() =>
        typeof window !== "undefined" && window.localStorage
          ? window.localStorage
          : noopStorage,
      ),
      partialize: (state) => ({
        leftSidebarOpen: state.leftSidebarOpen,
        rightSidebarOpen: state.rightSidebarOpen,
        leftPanelTab: state.leftPanelTab,
        rightPanelTab: state.rightPanelTab,
        expandedFolders: state.expandedFolders,
        bookmarkedSlugs: state.bookmarkedSlugs,
        readableLineLength: state.readableLineLength,
        propertiesCollapsed: state.propertiesCollapsed,
      }),
    },
  ),
);
