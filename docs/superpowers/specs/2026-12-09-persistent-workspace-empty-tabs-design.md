# Persistent Workspace Layout & Empty Tab State Design

**Date:** 2026-12-09
**Status:** Approved for planning

## 1. Problem Statement

Two UX issues currently affect navigation and tab management in the Brainspace Obsidian web app:

1. **Full-screen loading flash & lost layout on navigation:** `WorkspaceShell` (Ribbon, LeftSidebar, TabBar, RightSidebar, StatusBar) is rendered inside `VaultNotePage`, which is wrapped by a full-screen `<Suspense fallback={<div className="flex h-dvh ...">Loading note…</div>}>` in `web/src/app/notes/[[...slug]]/page.tsx` and `web/src/app/page.tsx`. Every route change unmounts the entire workspace shell and replaces the screen with `Loading note…`, losing sidebar scroll positions, panel state, and visual continuity.
2. **Cannot close all tabs:** `TabBar` falls back to `[{ slug: currentSlug, title: currentTitle }]` whenever `openTabs` is empty, preventing users from closing the last tab into an Obsidian-style empty state.

## 2. Goals & Non-Goals

### Goals
- Keep `WorkspaceShell` mounted across all navigations between `/` and `/notes/[[...slug]]`.
- Scope route loading indicators to the center reading pane (`#workspace-main-scroll`) instead of the full viewport.
- Allow closing every unpinned tab—including the last tab—via the `×` button or middle-click.
- Render an Obsidian-style Empty State in the center pane when no tabs are open, with quick actions (Quick Switcher, Graph View, and sidebar prompt).
- Ensure clicking any note (including the note matching the current browser URL) while in the Empty State re-opens that tab and exits the Empty State.

### Non-Goals
- Adding a "Close all tabs" / "Close other tabs" context menu (users close tabs individually via `×` or middle-click).
- Changing how pinned tabs behave (pinned tabs still cannot be closed without unpinning first).
- Replacing Next.js Server Component note/canvas rendering with a client-side JSON API.

## 3. Architecture & Data Flow

### 3.1 Route Group Persistent Layout
Introduce a Next.js App Router route group `web/src/app/(workspace)/`:
- Move `web/src/app/page.tsx` → `web/src/app/(workspace)/page.tsx`
- Move `web/src/app/notes/[[...slug]]/page.tsx` → `web/src/app/(workspace)/notes/[[...slug]]/page.tsx`
- Add `web/src/app/(workspace)/layout.tsx`

URLs (`/` and `/notes/...`) remain unchanged. Because `layout.tsx` does not unmount on client-side route transitions between `/` and `/notes/...`, `WorkspaceShell` and all sidebars/panels remain mounted.

`web/src/app/(workspace)/layout.tsx` (Server Component):
- Calls `getCachedVaultIndex()` to obtain vault-wide data (`tree`, `notes`, `tagTree`, `graph`).
- Renders `<WorkspaceShell tree={index.tree} notes={notes} tagTree={index.tagTree} graph={index.graph}>{children}</WorkspaceShell>`.

### 3.2 Scoped Loading State
In `web/src/app/(workspace)/page.tsx` and `web/src/app/(workspace)/notes/[[...slug]]/page.tsx`:
- Keep `<Suspense>` around `<VaultNotePage />`, but change its fallback from `h-dvh` full-screen text to an inline pane loading state (`flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground` with `"Loading note…"` / `"Loading vault…"`), rendering cleanly inside `#workspace-main-scroll`.

### 3.3 Active Note Synchronization (`ActiveNoteSync`)
Previously, `VaultNotePage` passed per-note props (`currentNote`, `headings`, `backlinks`, `unlinkedMentions`, `outgoingLinks`) directly to `WorkspaceShell`. Now that `WorkspaceShell` lives in the parent layout:
- Add a non-persisted `activeNoteContext` slice to `useWorkspaceStore` (or a dedicated lightweight store/context) containing:
  - `currentNote: ObsidianNote | null`
  - `headings: HeadingItem[]`
  - `backlinks: BacklinkItem[]`
  - `unlinkedMentions: UnlinkedMentionItem[]`
  - `outgoingLinks: OutgoingLinkItem[]`
  - `setActiveNoteContext(payload)`
- `VaultNotePage` returns a fragment containing:
  1. `<ActiveNoteSync note={...} headings={...} backlinks={...} unlinkedMentions={...} outgoingLinks={...} />`
  2. The center-pane content (`<NoteReader />`, `<CanvasViewer />`, or empty-vault message).
- `ActiveNoteSync` (Client Component) runs a `useEffect` on mount / note change to call `setActiveNoteContext(...)` and `syncActiveNote(note.slug, note.title)` (when `note.slug` is non-empty).
- `WorkspaceShell` reads `activeNoteContext` from the store to feed `MobileHeader`, `LeftSidebar` (`currentSlug`), `TabBar` (`currentSlug`, `currentTitle`), `RightSidebar`, and `StatusBar`.

## 4. Empty Tab State & Edge Cases

### 4.1 Closing the Last Tab
In `web/src/stores/workspace-store.ts`:
- `closeTab(slug, currentSlug, validSlugs)` removes `slug` from `openTabs` (if unpinned).
- When `nextTabs.length === 0`:
  - `openTabs` becomes `[]`.
  - `globalGraphActive` is reset to `false`.
  - `splitNoteSlug` is reset to `null` (so closing the last tab also closes any dangling split pane).
  - Returns `null` (no route change required).

In `web/src/components/layout/tab-bar.tsx`:
- After hydration (`mounted === true`), `displayTabs` uses `rawTabs` directly without falling back to `[{ slug: currentSlug, title: currentTitle }]`.
- When `mounted === false` (SSR / initial hydration), keep the single-tab fallback so SSR matches initial render before `localStorage` state hydrates.
- Disable the Split View toggle when `displayTabs.length === 0` (and no split is currently open).

### 4.2 Rendering the Empty State
In `web/src/components/layout/workspace-shell.tsx`:
- Define `isWorkspaceEmpty = mounted && validOpenTabs.length === 0` (where `validOpenTabs` filters `openTabs` to `GLOBAL_GRAPH_TAB_SLUG` or valid note slugs).
- When `isWorkspaceEmpty` is `true`:
  - Center pane renders `<EmptyTabState />` instead of `{children}` (and instead of `GraphView`).
  - `activeSlug` passed to `LeftSidebar` / `RightSidebar` is `""` (no file highlighted in the file tree).
  - `RightSidebar` receives empty arrays (`headings: []`, `backlinks: []`, `unlinkedMentions: []`, `outgoingLinks: []`) and `currentSlug: ""`.
  - `StatusBar` receives `backlinksCount: 0`, `wordCount: 0`, `charCount: 0`.
  - `MobileHeader` displays `"Brainspace"` as `currentTitle`.

`<EmptyTabState />` displays:
- Subtle icon + `"No file is open"` heading
- Brief hint to select a note from the file explorer
- Action buttons:
  - **Open Quick Switcher** (`Ctrl/Cmd + K`) → calls `setCommandOpen(true)`
  - **Open Graph View** (`Ctrl/Cmd + G`) → calls `openGlobalGraphTab()`

### 4.3 Re-opening a Note from Empty State (Same-URL Case)
If the user is on `/notes/foo`, closes the last tab (entering Empty State while the browser URL is still `/notes/foo`), and then clicks `foo` in `LeftSidebar` or `QuickSwitcher` (or Graph View):
- Next.js `<Link href="/notes/foo">` or `router.push("/notes/foo")` will **not** remount `ActiveNoteSync` because the URL did not change.
- Therefore, navigation triggers (`FileExplorer` file click, `QuickSwitcher` item select, and `GraphView` node click) must also ensure `syncActiveNote(note.slug, note.title)` is called (or `openTab(slug, title)`) so clicking the same note as the current URL immediately opens the tab and exits Empty State.

### 4.4 Direct URL Load vs. Empty State
- On a fresh page load or browser reload at `/notes/foo`, `ActiveNoteSync` runs on mount and calls `syncActiveNote("foo", title)`, ensuring `"foo"` is present in `openTabs` and rendered normally (never stuck in Empty State when visiting a note URL directly).

## 5. Testing & Verification Plan
- **Unit tests (`workspace-store`):**
  - Closing the only unpinned tab leaves `openTabs` as `[]`, sets `globalGraphActive: false` and `splitNoteSlug: null`, and returns `null`.
  - Closing a pinned tab is still blocked.
  - Calling `syncActiveNote` when `openTabs` is `[]` re-opens the tab.
- **Typecheck & Build:**
  - Run `npm run build` (or `npx tsc --noEmit` + `npm run build`) in `web/` to verify static generation (`generateStaticParams`) and App Router route group compilation succeed without errors.
- **Manual / Browser Verification:**
  - Navigate between multiple notes and verify the sidebar, ribbon, and tab bar stay mounted without full-screen `Loading note…`.
  - Close all tabs one by one until `EmptyTabState` appears; verify Quick Switcher, Graph View, and clicking the same note in the file tree all exit Empty State cleanly.
