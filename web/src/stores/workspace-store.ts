"use client";

import { create } from "zustand";
import {
  createJSONStorage,
  persist,
  type StateStorage,
} from "zustand/middleware";

import {
  createDefaultGraphSettings,
  normalizeGraphSettings,
  type GraphMode,
  type GraphSettings,
} from "@/lib/obsidian/graph-settings";
import type {
  BacklinkItem,
  HeadingItem,
  ObsidianNote,
  OutgoingLinkItem,
  UnlinkedMentionItem,
} from "@/lib/obsidian/types";

export const GLOBAL_GRAPH_TAB_SLUG = "__graph__";

export interface ActiveNoteContext {
  currentNote: ObsidianNote | null;
  headings: HeadingItem[];
  backlinks: BacklinkItem[];
  unlinkedMentions: UnlinkedMentionItem[];
  outgoingLinks: OutgoingLinkItem[];
}

export const EMPTY_ACTIVE_NOTE_CONTEXT: ActiveNoteContext = {
  currentNote: null,
  headings: [],
  backlinks: [],
  unlinkedMentions: [],
  outgoingLinks: [],
};

export interface WorkspaceTab {
  slug: string;
  title: string;
  pinned?: boolean;
  kind?: "note" | "graph";
}

const MAX_OPEN_TABS = 20;
const MAX_HISTORY_LENGTH = 50;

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
  openTabs: WorkspaceTab[];
  historyStack: string[];
  historyIndex: number;
  readableLineLength: boolean;
  propertiesCollapsed: boolean;
  commandOpen: boolean;
  commandInitialQuery: string;
  searchQuery: string;
  searchOpenNonce: number;
  globalGraphActive: boolean;
  isEmptyWorkspace: boolean;
  globalGraphSettings: GraphSettings;
  localGraphSettings: GraphSettings;
  activeNoteContext: ActiveNoteContext;
  setActiveNoteContext: (context: ActiveNoteContext) => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarOpen: (open: boolean) => void;
  toggleRightSidebar: () => void;
  setLeftPanelTab: (tab: LeftPanelTab) => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  toggleFolder: (path: string) => void;
  expandFolder: (folderPath: string) => void;
  toggleBookmark: (slug: string) => void;
  bookmarkTabs: (slugs: string[]) => void;
  toggleReadableLineLength: () => void;
  togglePropertiesCollapsed: () => void;
  setCommandOpen: (open: boolean) => void;
  openQuickSwitcherWithQuery: (query: string) => void;
  setSearchQuery: (query: string) => void;
  openSearchWithQuery: (query: string) => void;
  syncActiveNote: (slug: string, title: string) => void;
  closeTab: (slug: string, currentSlug: string, validSlugs?: Set<string>) => string | null;
  togglePinTab: (slug: string) => void;
  closeOtherTabs: (slug: string) => void;
  closeAllTabs: (currentSlug?: string, validSlugs?: Set<string>) => string | null;
  goBack: () => string | null;
  goForward: () => string | null;
  openGlobalGraphTab: () => void;
  setGlobalGraphActive: (active: boolean) => void;
  updateGraphSettings: (
    mode: GraphMode,
    updater: (prev: GraphSettings) => GraphSettings
  ) => void;
  resetGraphSettings: (mode: GraphMode) => void;
}

const WORKSPACE_STORAGE_VERSION = 1;
const LEFT_PANEL_TABS: readonly LeftPanelTab[] = ["files", "search", "bookmarks"];
const RIGHT_PANEL_TABS: readonly RightPanelTab[] = [
  "outline",
  "graph",
  "backlinks",
  "outgoing",
  "tags",
];

type PersistedWorkspace = Pick<
  WorkspaceState,
  | "leftSidebarOpen"
  | "rightSidebarOpen"
  | "leftPanelTab"
  | "rightPanelTab"
  | "expandedFolders"
  | "bookmarkedSlugs"
  | "openTabs"
  | "isEmptyWorkspace"
  | "readableLineLength"
  | "propertiesCollapsed"
  | "globalGraphSettings"
  | "localGraphSettings"
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pickOneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function pickStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function normalizeTab(value: unknown): WorkspaceTab | null {
  if (!isRecord(value) || typeof value.slug !== "string" || value.slug.length === 0) {
    return null;
  }
  if (value.slug === GLOBAL_GRAPH_TAB_SLUG) return null;
  const tab: WorkspaceTab = {
    slug: value.slug,
    title: typeof value.title === "string" && value.title ? value.title : value.slug,
  };
  if (value.pinned === true) tab.pinned = true;
  if (value.kind === "note" || value.kind === "graph") tab.kind = value.kind;
  return tab;
}

/**
 * Validates untrusted persisted workspace data field by field; anything malformed
 * falls back to the current (default) value so a corrupted localStorage entry cannot crash the UI.
 */
export function normalizePersistedWorkspace(
  persisted: unknown,
  current: PersistedWorkspace
): PersistedWorkspace {
  const data = isRecord(persisted) ? persisted : {};
  const openTabs = Array.isArray(data.openTabs)
    ? data.openTabs
        .map(normalizeTab)
        .filter((tab): tab is WorkspaceTab => tab !== null)
        .slice(0, MAX_OPEN_TABS)
    : current.openTabs;

  return {
    leftSidebarOpen: pickBoolean(data.leftSidebarOpen, current.leftSidebarOpen),
    rightSidebarOpen: pickBoolean(data.rightSidebarOpen, current.rightSidebarOpen),
    leftPanelTab: pickOneOf(data.leftPanelTab, LEFT_PANEL_TABS, current.leftPanelTab),
    rightPanelTab: pickOneOf(data.rightPanelTab, RIGHT_PANEL_TABS, current.rightPanelTab),
    expandedFolders: pickStringArray(data.expandedFolders),
    bookmarkedSlugs: pickStringArray(data.bookmarkedSlugs),
    openTabs,
    isEmptyWorkspace: pickBoolean(data.isEmptyWorkspace, current.isEmptyWorkspace),
    readableLineLength: pickBoolean(data.readableLineLength, current.readableLineLength),
    propertiesCollapsed: pickBoolean(data.propertiesCollapsed, current.propertiesCollapsed),
    globalGraphSettings: normalizeGraphSettings(data.globalGraphSettings, "global"),
    localGraphSettings: normalizeGraphSettings(data.localGraphSettings, "local"),
  };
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
    (set, get) => ({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      leftPanelTab: "files",
      rightPanelTab: "outline",
      expandedFolders: [],
      bookmarkedSlugs: [],
      openTabs: [],
      historyStack: [],
      historyIndex: -1,
      readableLineLength: true,
      propertiesCollapsed: false,
      commandOpen: false,
      commandInitialQuery: "",
      searchQuery: "",
      searchOpenNonce: 0,
      globalGraphActive: false,
      isEmptyWorkspace: false,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
      activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
      setActiveNoteContext: (activeNoteContext) => set({ activeNoteContext }),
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
      bookmarkTabs: (slugs) =>
        set((state) => {
          const existing = new Set(state.bookmarkedSlugs);
          const additions = slugs.filter((s) => s && !existing.has(s));
          if (additions.length === 0) return state;
          return {
            bookmarkedSlugs: [...state.bookmarkedSlugs, ...additions],
          };
        }),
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
      syncActiveNote: (slug, title) => {
        if (!slug) return;
        set((state) => {
          const existingIdx = state.openTabs.findIndex((t) => t.slug === slug);
          let nextTabs: WorkspaceTab[];
          if (existingIdx !== -1) {
            nextTabs = state.openTabs.map((t, idx) =>
              idx === existingIdx ? { ...t, title } : t
            );
          } else {
            nextTabs = [...state.openTabs, { slug, title }];
            while (nextTabs.length > MAX_OPEN_TABS) {
              const firstUnpinned = nextTabs.findIndex((t) => !t.pinned);
              if (firstUnpinned === -1) {
                nextTabs.shift();
              } else {
                nextTabs.splice(firstUnpinned, 1);
              }
            }
          }

          let nextHistory = state.historyStack;
          let nextIndex = state.historyIndex;
          if (state.historyStack[state.historyIndex] !== slug) {
            const truncated = state.historyStack.slice(0, state.historyIndex + 1);
            truncated.push(slug);
            if (truncated.length > MAX_HISTORY_LENGTH) {
              nextHistory = truncated.slice(truncated.length - MAX_HISTORY_LENGTH);
            } else {
              nextHistory = truncated;
            }
            nextIndex = nextHistory.length - 1;
          }

          return {
            openTabs: nextTabs,
            historyStack: nextHistory,
            historyIndex: nextIndex,
            globalGraphActive: false,
            isEmptyWorkspace: false,
          };
        });
      },
      closeTab: (slug, currentSlug, validSlugs) => {
        const state = get();
        const idx = state.openTabs.findIndex((t) => t.slug === slug);
        if (idx === -1 || state.openTabs[idx].pinned) {
          return null;
        }
        const nextTabs = state.openTabs.filter((t) => t.slug !== slug);
        if (nextTabs.length === 0) {
          set({
            openTabs: nextTabs,
            globalGraphActive: false,
            isEmptyWorkspace: true,
          });
          return null;
        }
        set({ openTabs: nextTabs });

        if (slug !== currentSlug) {
          return null;
        }
        const isValid = (t: WorkspaceTab) =>
          !validSlugs || validSlugs.has(t.slug);
        for (let i = idx; i < nextTabs.length; i++) {
          if (isValid(nextTabs[i])) return nextTabs[i].slug;
        }
        for (let i = idx - 1; i >= 0; i--) {
          if (isValid(nextTabs[i])) return nextTabs[i].slug;
        }
        return null;
      },
      togglePinTab: (slug) =>
        set((state) => {
          const toggled = state.openTabs.map((t) =>
            t.slug === slug ? { ...t, pinned: !t.pinned } : t
          );
          const pinned = toggled.filter((t) => t.pinned);
          const unpinned = toggled.filter((t) => !t.pinned);
          return { openTabs: [...pinned, ...unpinned] };
        }),
      closeOtherTabs: (slug) =>
        set((state) => ({
          openTabs: state.openTabs.filter((t) => t.slug === slug || t.pinned),
        })),
      closeAllTabs: (currentSlug, validSlugs) => {
        const state = get();
        const remaining = state.openTabs.filter((t) => t.pinned);
        if (remaining.length === 0) {
          set({
            openTabs: [],
            globalGraphActive: false,
            isEmptyWorkspace: true,
          });
          return null;
        }
        set({ openTabs: remaining });
        if (currentSlug && !remaining.some((t) => t.slug === currentSlug)) {
          const firstValid = remaining.find(
            (t) => !validSlugs || validSlugs.has(t.slug)
          );
          return firstValid?.slug ?? null;
        }
        return null;
      },
      goBack: () => {
        const state = get();
        if (state.historyIndex <= 0) return null;
        const nextIndex = state.historyIndex - 1;
        set({ historyIndex: nextIndex, globalGraphActive: false });
        return state.historyStack[nextIndex] ?? null;
      },
      goForward: () => {
        const state = get();
        if (state.historyIndex >= state.historyStack.length - 1) return null;
        const nextIndex = state.historyIndex + 1;
        set({ historyIndex: nextIndex, globalGraphActive: false });
        return state.historyStack[nextIndex] ?? null;
      },
      openGlobalGraphTab: () => set({ globalGraphActive: true }),
      setGlobalGraphActive: (active) => set({ globalGraphActive: active }),
      updateGraphSettings: (mode, updater) =>
        set((state) => {
          const key =
            mode === "global" ? "globalGraphSettings" : "localGraphSettings";
          const next = normalizeGraphSettings(updater(state[key]), mode);
          return { [key]: next } as Partial<WorkspaceState>;
        }),
      resetGraphSettings: (mode) =>
        set(() => {
          const key =
            mode === "global" ? "globalGraphSettings" : "localGraphSettings";
          return {
            [key]: createDefaultGraphSettings(mode),
          } as Partial<WorkspaceState>;
        }),
    }),
    {
      name: "knowledge-workspace",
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
        openTabs: state.openTabs,
        isEmptyWorkspace: state.isEmptyWorkspace,
        readableLineLength: state.readableLineLength,
        propertiesCollapsed: state.propertiesCollapsed,
        globalGraphSettings: state.globalGraphSettings,
        localGraphSettings: state.localGraphSettings,
      }),
      version: WORKSPACE_STORAGE_VERSION,
      // v0 → v1 changed no shape; `merge` validates every field, so older payloads pass through.
      migrate: (persistedState) => persistedState as PersistedWorkspace,
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...normalizePersistedWorkspace(persistedState, currentState),
      }),
    },
  ),
);
