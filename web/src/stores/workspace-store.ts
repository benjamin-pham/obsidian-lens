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
export const HISTORY_TAB_SLUG = "__history__";

export interface HistoryTarget {
  scope: "vault" | "file";
  filePath?: string;
  commitSha?: string;
  compareFromSha?: string;
}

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
  kind?: "note" | "graph" | "history";
}

const MAX_OPEN_TABS = 20;
const MAX_HISTORY_LENGTH = 50;

export type LeftPanelTab = "files" | "search" | "bookmarks";
export type RightPanelTab =
  | "outline"
  | "graph"
  | "backlinks"
  | "outgoing"
  | "tags"
  | "chat"
  | "history";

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
  historyViewActive: boolean;
  historyTarget: HistoryTarget | null;
  isEmptyWorkspace: boolean;
  globalGraphSettings: GraphSettings;
  localGraphSettings: GraphSettings;
  activeNoteContext: ActiveNoteContext;
  /** Vault whose per-vault fields are currently loaded in the flat state (null before the first switch). */
  currentVault: string | null;
  /** Saved per-vault fields of every other vault, keyed by vault name. */
  vaultSnapshots: Record<string, VaultWorkspace>;
  /** Saves the current vault's per-vault fields and loads `name`'s (or defaults). */
  switchVault: (name: string) => void;
  /** Drops snapshots of vaults not in `names` (compared in NFC). */
  pruneVaultSnapshots: (names: string[]) => void;
  setActiveNoteContext: (context: ActiveNoteContext) => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarOpen: (open: boolean) => void;
  toggleRightSidebar: () => void;
  setLeftPanelTab: (tab: LeftPanelTab) => void;
  setRightPanelTab: (tab: RightPanelTab) => void;
  toggleFolder: (path: string) => void;
  expandFolder: (folderPath: string) => void;
  collapseAllFolders: () => void;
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
  openHistoryTab: (target?: HistoryTarget) => void;
  setHistoryViewActive: (active: boolean) => void;
  closeHistoryTab: () => void;
  updateGraphSettings: (
    mode: GraphMode,
    updater: (prev: GraphSettings) => GraphSettings
  ) => void;
  resetGraphSettings: (mode: GraphMode) => void;
}

/** Fields saved and restored per vault by `switchVault`; every other persisted field is shared. */
export type VaultWorkspace = Pick<
  WorkspaceState,
  | "openTabs"
  | "historyStack"
  | "historyIndex"
  | "expandedFolders"
  | "bookmarkedSlugs"
  | "isEmptyWorkspace"
  | "globalGraphSettings"
  | "localGraphSettings"
>;

const WORKSPACE_STORAGE_KEY = "knowledge-workspace-v2";
/** Pre-multi-vault key: removed on load, not migrated (its tabs have no vault). */
const LEGACY_WORKSPACE_STORAGE_KEY = "knowledge-workspace";
const WORKSPACE_STORAGE_VERSION = 2;
const LEFT_PANEL_TABS: readonly LeftPanelTab[] = ["files", "search", "bookmarks"];
const RIGHT_PANEL_TABS: readonly RightPanelTab[] = [
  "outline",
  "graph",
  "backlinks",
  "outgoing",
  "tags",
  "chat",
  "history",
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
  | "currentVault"
  | "vaultSnapshots"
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

function appendTabWithEviction(tabs: WorkspaceTab[], tab: WorkspaceTab): WorkspaceTab[] {
  const nextTabs = [...tabs, tab];
  while (nextTabs.length > MAX_OPEN_TABS) {
    const firstUnpinned = nextTabs.findIndex((t) => !t.pinned);
    if (firstUnpinned === -1) {
      nextTabs.shift();
    } else {
      nextTabs.splice(firstUnpinned, 1);
    }
  }
  return nextTabs;
}

function normalizeTab(value: unknown): WorkspaceTab | null {
  if (!isRecord(value) || typeof value.slug !== "string" || value.slug.length === 0) {
    return null;
  }
  if (value.slug === GLOBAL_GRAPH_TAB_SLUG || value.slug === HISTORY_TAB_SLUG) {
    return null;
  }
  const tab: WorkspaceTab = {
    slug: value.slug,
    title: typeof value.title === "string" && value.title ? value.title : value.slug,
  };
  if (value.pinned === true) tab.pinned = true;
  if (value.kind === "note" || value.kind === "graph" || value.kind === "history") {
    tab.kind = value.kind;
  }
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
    currentVault:
      typeof data.currentVault === "string" && data.currentVault
        ? data.currentVault
        : current.currentVault,
    vaultSnapshots: normalizeVaultSnapshots(data.vaultSnapshots),
  };
}

function createDefaultVaultWorkspace(): VaultWorkspace {
  return {
    openTabs: [],
    historyStack: [],
    historyIndex: -1,
    expandedFolders: [],
    bookmarkedSlugs: [],
    isEmptyWorkspace: false,
    globalGraphSettings: createDefaultGraphSettings("global"),
    localGraphSettings: createDefaultGraphSettings("local"),
  };
}

const DEFAULT_SHARED_WORKSPACE: Omit<PersistedWorkspace, keyof VaultWorkspace> = {
  leftSidebarOpen: true,
  rightSidebarOpen: true,
  leftPanelTab: "files",
  rightPanelTab: "outline",
  readableLineLength: true,
  propertiesCollapsed: false,
  currentVault: null,
  vaultSnapshots: {},
};

/**
 * Validates one untrusted vault snapshot with the same per-field normalisers as the
 * top-level payload; malformed fields fall back to defaults.
 */
function normalizeVaultWorkspace(value: unknown): VaultWorkspace {
  const defaults = createDefaultVaultWorkspace();
  const normalized = normalizePersistedWorkspace(
    isRecord(value) ? { ...value, vaultSnapshots: undefined } : {},
    { ...DEFAULT_SHARED_WORKSPACE, ...defaults },
  );
  const data = isRecord(value) ? value : {};
  const historyStack = pickStringArray(data.historyStack).slice(-MAX_HISTORY_LENGTH);
  const historyIndex =
    typeof data.historyIndex === "number" && Number.isInteger(data.historyIndex)
      ? Math.min(Math.max(data.historyIndex, -1), historyStack.length - 1)
      : historyStack.length - 1;
  return {
    openTabs: normalized.openTabs,
    historyStack,
    historyIndex,
    expandedFolders: normalized.expandedFolders,
    bookmarkedSlugs: normalized.bookmarkedSlugs,
    isEmptyWorkspace: normalized.isEmptyWorkspace,
    globalGraphSettings: normalized.globalGraphSettings,
    localGraphSettings: normalized.localGraphSettings,
  };
}

function normalizeVaultSnapshots(value: unknown): Record<string, VaultWorkspace> {
  if (!isRecord(value)) return {};
  const snapshots: Record<string, VaultWorkspace> = {};
  for (const [name, snapshot] of Object.entries(value)) {
    if (name) snapshots[name] = normalizeVaultWorkspace(snapshot);
  }
  return snapshots;
}

function pickVaultWorkspace(state: WorkspaceState): VaultWorkspace {
  return {
    openTabs: state.openTabs.filter((t) => t.slug !== HISTORY_TAB_SLUG),
    historyStack: state.historyStack,
    historyIndex: state.historyIndex,
    expandedFolders: state.expandedFolders,
    bookmarkedSlugs: state.bookmarkedSlugs,
    isEmptyWorkspace: state.isEmptyWorkspace,
    globalGraphSettings: state.globalGraphSettings,
    localGraphSettings: state.localGraphSettings,
  };
}

function removeLegacyWorkspaceStorage() {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(LEGACY_WORKSPACE_STORAGE_KEY);
    }
  } catch {
    // Storage may be unavailable (privacy mode); nothing to clean up then.
  }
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
      historyViewActive: false,
      historyTarget: null,
      isEmptyWorkspace: false,
      globalGraphSettings: createDefaultGraphSettings("global"),
      localGraphSettings: createDefaultGraphSettings("local"),
      activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
      currentVault: null,
      vaultSnapshots: {},
      switchVault: (name) =>
        set((state) => {
          if (name === state.currentVault) return state;
          const vaultSnapshots = { ...state.vaultSnapshots };
          if (state.currentVault !== null) {
            vaultSnapshots[state.currentVault] = pickVaultWorkspace(state);
          }
          const saved = vaultSnapshots[name];
          // The loaded vault lives in the flat fields; its snapshot would only go stale.
          delete vaultSnapshots[name];
          return {
            ...(saved ? normalizeVaultWorkspace(saved) : createDefaultVaultWorkspace()),
            currentVault: name,
            vaultSnapshots,
            activeNoteContext: EMPTY_ACTIVE_NOTE_CONTEXT,
            commandOpen: false,
            commandInitialQuery: "",
            searchQuery: "",
            globalGraphActive: false,
            historyViewActive: false,
            historyTarget: null,
          };
        }),
      pruneVaultSnapshots: (names) =>
        set((state) => {
          const keep = new Set(names.map((n) => n.normalize("NFC")));
          const entries = Object.entries(state.vaultSnapshots);
          const kept = entries.filter(([name]) => keep.has(name.normalize("NFC")));
          if (kept.length === entries.length) return state;
          return { vaultSnapshots: Object.fromEntries(kept) };
        }),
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
      collapseAllFolders: () => set({ expandedFolders: [] }),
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
            nextTabs = appendTabWithEviction(state.openTabs, { slug, title });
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
            historyViewActive: false,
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
        const closedHistory = slug === HISTORY_TAB_SLUG;
        if (nextTabs.length === 0) {
          set({
            openTabs: nextTabs,
            globalGraphActive: false,
            historyViewActive: false,
            ...(closedHistory ? { historyTarget: null } : {}),
            isEmptyWorkspace: true,
          });
          return null;
        }
        set({
          openTabs: nextTabs,
          ...(closedHistory ? { historyViewActive: false, historyTarget: null } : {}),
        });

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
        set((state) => {
          const nextTabs = state.openTabs.filter((t) => t.slug === slug || t.pinned);
          const hasHistory = nextTabs.some((t) => t.slug === HISTORY_TAB_SLUG);
          return {
            openTabs: nextTabs,
            ...(hasHistory ? {} : { historyViewActive: false, historyTarget: null }),
          };
        }),
      closeAllTabs: (currentSlug, validSlugs) => {
        const state = get();
        const remaining = state.openTabs.filter((t) => t.pinned);
        const hasHistory = remaining.some((t) => t.slug === HISTORY_TAB_SLUG);
        if (remaining.length === 0) {
          set({
            openTabs: [],
            globalGraphActive: false,
            historyViewActive: false,
            historyTarget: null,
            isEmptyWorkspace: true,
          });
          return null;
        }
        set({
          openTabs: remaining,
          ...(hasHistory ? {} : { historyViewActive: false, historyTarget: null }),
        });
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
        set({
          historyIndex: nextIndex,
          globalGraphActive: false,
          historyViewActive: false,
        });
        return state.historyStack[nextIndex] ?? null;
      },
      goForward: () => {
        const state = get();
        if (state.historyIndex >= state.historyStack.length - 1) return null;
        const nextIndex = state.historyIndex + 1;
        set({
          historyIndex: nextIndex,
          globalGraphActive: false,
          historyViewActive: false,
        });
        return state.historyStack[nextIndex] ?? null;
      },
      openGlobalGraphTab: () =>
        set({ globalGraphActive: true, historyViewActive: false }),
      setGlobalGraphActive: (active) =>
        set({
          globalGraphActive: active,
          ...(active ? { historyViewActive: false } : {}),
        }),
      openHistoryTab: (target) =>
        set((state) => {
          const existingIdx = state.openTabs.findIndex(
            (t) => t.slug === HISTORY_TAB_SLUG
          );
          const nextTabs =
            existingIdx !== -1
              ? state.openTabs.map((t, idx) =>
                  idx === existingIdx
                    ? { ...t, title: "History", kind: "history" as const }
                    : t
                )
              : appendTabWithEviction(state.openTabs, {
                  slug: HISTORY_TAB_SLUG,
                  title: "History",
                  kind: "history",
                });
          return {
            openTabs: nextTabs,
            historyViewActive: true,
            globalGraphActive: false,
            isEmptyWorkspace: false,
            historyTarget: target ?? state.historyTarget ?? { scope: "vault" },
          };
        }),
      setHistoryViewActive: (active) =>
        set({
          historyViewActive: active,
          ...(active ? { globalGraphActive: false } : {}),
        }),
      closeHistoryTab: () =>
        set((state) => {
          const nextTabs = state.openTabs.filter(
            (t) => t.slug !== HISTORY_TAB_SLUG
          );
          return {
            openTabs: nextTabs,
            historyViewActive: false,
            historyTarget: null,
            isEmptyWorkspace: nextTabs.length === 0 ? true : state.isEmptyWorkspace,
          };
        }),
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
      name: WORKSPACE_STORAGE_KEY,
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
        openTabs: state.openTabs.filter((t) => t.slug !== HISTORY_TAB_SLUG),
        isEmptyWorkspace: state.isEmptyWorkspace,
        readableLineLength: state.readableLineLength,
        propertiesCollapsed: state.propertiesCollapsed,
        globalGraphSettings: state.globalGraphSettings,
        localGraphSettings: state.localGraphSettings,
        currentVault: state.currentVault,
        vaultSnapshots: state.vaultSnapshots,
      }),
      version: WORKSPACE_STORAGE_VERSION,
      // `merge` validates every field, so any payload under this key passes through.
      migrate: (persistedState) => persistedState as PersistedWorkspace,
      onRehydrateStorage: () => () => removeLegacyWorkspaceStorage(),
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...normalizePersistedWorkspace(persistedState, currentState),
      }),
    },
  ),
);
