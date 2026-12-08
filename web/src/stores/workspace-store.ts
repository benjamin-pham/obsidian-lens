"use client";

import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";

export type RightPanelTab = "outline" | "graph" | "backlinks";

export interface WorkspaceState {
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  rightPanelTab: RightPanelTab;
  expandedFolders: string[];
  commandOpen: boolean;
  globalGraphOpen: boolean;
  toggleLeftSidebar: () => void;
  toggleRightSidebar: () => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  toggleFolder: (path: string) => void;
  setCommandOpen: (open: boolean) => void;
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
      rightPanelTab: "outline",
      expandedFolders: [],
      commandOpen: false,
      globalGraphOpen: false,
      toggleLeftSidebar: () =>
        set((state) => ({ leftSidebarOpen: !state.leftSidebarOpen })),
      toggleRightSidebar: () =>
        set((state) => ({ rightSidebarOpen: !state.rightSidebarOpen })),
      setRightPanelTab: (tab) => set({ rightPanelTab: tab }),
      toggleFolder: (path) =>
        set((state) => ({
          expandedFolders: state.expandedFolders.includes(path)
            ? state.expandedFolders.filter((p) => p !== path)
            : [...state.expandedFolders, path],
        })),
      setCommandOpen: (open) => set({ commandOpen: open }),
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
        rightPanelTab: state.rightPanelTab,
        expandedFolders: state.expandedFolders,
      }),
    },
  ),
);
