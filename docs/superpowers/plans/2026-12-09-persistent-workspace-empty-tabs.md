# Persistent Workspace Layout & Empty Tab State Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Keep `WorkspaceShell` persistently mounted across note navigations (eliminating full-screen `Loading note…` flashes) and allow closing every unpinned tab into an Obsidian-style empty workspace state.

**Architecture:** Move `WorkspaceShell` into a Next.js App Router route-group layout (`web/src/app/(workspace)/layout.tsx`) wrapping `/` and `/notes/[[...slug]]`, scope `<Suspense>` loading fallbacks to the center reading pane, and bridge per-note metadata (`currentNote`, `headings`, `backlinks`, `unlinkedMentions`, `outgoingLinks`) via a non-persisted `activeNoteContext` slice in `useWorkspaceStore` updated by `<ActiveNoteSync />`. Remove the single-tab fallback in `TabBar` after hydration so closing the last tab enters `<EmptyTabState />`, while navigation triggers (`FileExplorer`, `QuickSwitcher`, `GraphView`) re-sync tabs even when clicking the same slug as the current URL.

**Tech Stack:** Next.js 16.5 (App Router), React 19, TypeScript, Zustand 5, Vitest, `@testing-library/react`, Tailwind CSS, Lucide icons.

**Spec:** [2026-12-09-persistent-workspace-empty-tabs-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-09-persistent-workspace-empty-tabs-design.md)

## Global Constraints

- URLs `/` and `/notes/[[...slug]]` must remain unchanged.
- `WorkspaceShell` must not unmount during client-side navigation between `/` and `/notes/...`.
- Pinned tabs remain non-closable until unpinned (`!tab.pinned`).
- No "Close all tabs" / "Close other tabs" context menu is added; users close tabs via `×` or middle-click.
- Direct URL loads (e.g., `/notes/foo` on fresh load or reload) must open the note normally rather than staying in Empty State.
- All commands and tests run inside `web/` (`npm test`, `npx tsc --noEmit`, `npm run build`).

## Review Focus

- **Closing the last tab while Split View is open:** `closeTab` must clear `splitNoteSlug` to `null` and `globalGraphActive` to `false` when `openTabs` becomes empty so no dangling split pane or graph remains over `EmptyTabState`.
- **Re-opening the same note as the current URL from Empty State:** Clicking a note in `FileExplorer` or `QuickSwitcher` (or `GraphView`) whose slug matches the current browser URL will not trigger a Next.js route remount; callers must invoke `syncActiveNote` directly so Empty State exits immediately.
- **SSR / pre-hydration rendering of `TabBar`:** Before `mounted === true`, `TabBar` must still render the fallback tab from `currentSlug`/`currentTitle` so SSR HTML matches initial hydration without layout shift.
- **Navigating to a non-existent `/notes/missing` slug:** `VaultNotePage` must still call `notFound()` without corrupting `activeNoteContext` or `openTabs`.
- **Empty vault (`EMPTY_VAULT_NOTE`):** When `brainspace/` has no notes (`slug === ""`), `ActiveNoteSync` must not add an empty-slug tab to `openTabs`.

---

### File Structure

- **Modify:** `web/src/stores/workspace-store.ts` — Add non-persisted `activeNoteContext` state + `setActiveNoteContext`, and update `closeTab` to clear `splitNoteSlug` and `globalGraphActive` when `nextTabs.length === 0`.
- **Create:** `web/src/components/obsidian/active-note-sync.tsx` — Client component rendered by `VaultNotePage` that syncs `activeNoteContext` and calls `syncActiveNote`.
- **Create:** `web/src/components/layout/empty-tab-state.tsx` — Obsidian-style empty state with Quick Switcher (`Ctrl/Cmd + K`) and Graph View (`Ctrl/Cmd + G`) triggers.
- **Modify:** `web/src/components/layout/tab-bar.tsx` — Remove post-mount fallback to `currentSlug`, disable Split Right when `displayTabs.length === 0 && !isSplitOpen`.
- **Modify:** `web/src/components/layout/workspace-shell.tsx` — Accept vault-wide props (`tree`, `notes`, `tagTree`, `graph`, `children`), read `activeNoteContext` from store, and render `<EmptyTabState />` when `mounted && validOpenTabs.length === 0`.
- **Modify:** `web/src/components/layout/file-explorer.tsx` & `web/src/components/search/quick-switcher.tsx` & `web/src/components/obsidian/graph-view.tsx` — Ensure clicking/selecting a note calls `syncActiveNote` so same-URL re-open exits Empty State.
- **Modify:** `web/src/components/obsidian/vault-page.tsx` — Return `<ActiveNoteSync />` + main content directly instead of wrapping in `<WorkspaceShell>`.
- **Create:** `web/src/app/(workspace)/layout.tsx` — Persistent Server Layout loading `getCachedVaultIndex()` and rendering `<WorkspaceShell>`.
- **Move & Modify:** `web/src/app/page.tsx` → `web/src/app/(workspace)/page.tsx` and `web/src/app/notes/[[...slug]]/page.tsx` → `web/src/app/(workspace)/notes/[[...slug]]/page.tsx` with inline `<Suspense>` fallback inside the center pane.
- **Tests:** `web/tests/stores/workspace-store.test.ts`, `web/tests/components/layout/tab-bar.test.tsx`, `web/tests/components/layout/workspace-shell-empty.test.tsx`, `web/tests/components/layout/workspace-shell-mobile.test.tsx`, `web/tests/components/layout/workspace-shell-split.test.tsx`.

---

### Task 1: Store `activeNoteContext` & Last-Tab Close Behavior

**Files:**
- Modify: `web/src/stores/workspace-store.ts`
- Test: `web/tests/stores/workspace-store.test.ts`

**Interfaces:**
- Produces in `web/src/stores/workspace-store.ts`:
  - `export interface ActiveNoteContext { currentNote: ObsidianNote | null; headings: HeadingItem[]; backlinks: BacklinkItem[]; unlinkedMentions: UnlinkedMentionItem[]; outgoingLinks: OutgoingLinkItem[]; }`
  - `activeNoteContext: ActiveNoteContext` (non-persisted, initial `currentNote: null` and empty arrays)
  - `setActiveNoteContext: (ctx: ActiveNoteContext) => void`
  - `closeTab(slug: string, currentSlug: string, validSlugs?: Set<string>): string | null` (sets `globalGraphActive: false` and `splitNoteSlug: null` when `nextTabs.length === 0`)

- [ ] **Step 1: Write failing tests in `web/tests/stores/workspace-store.test.ts`**

Add tests covering:
1. `closeTab` on the last unpinned tab empties `openTabs`, resets `globalGraphActive: false` and `splitNoteSlug: null`, and returns `null`.
2. `closeTab` still refuses to close a pinned tab even when it is the only tab.
3. `syncActiveNote` re-opens a tab when `openTabs` is empty (`[]`).
4. `setActiveNoteContext` updates `activeNoteContext` without persisting it to `localStorage`.

```ts
  it("clears openTabs, splitNoteSlug, and globalGraphActive when closing the last unpinned tab", () => {
    useWorkspaceStore.setState({
      openTabs: [{ slug: "alpha", title: "Alpha" }],
      splitNoteSlug: "beta",
      globalGraphActive: true,
    });

    const next = useWorkspaceStore.getState().closeTab("alpha", "alpha");
    expect(next).toBeNull();
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(useWorkspaceStore.getState().splitNoteSlug).toBeNull();
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);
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
    useWorkspaceStore.setState({ openTabs: [] });
    useWorkspaceStore.getState().syncActiveNote("alpha", "Alpha");
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "alpha", title: "Alpha" },
    ]);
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
```

- [ ] **Step 2: Run tests to verify failure**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: FAIL (`setActiveNoteContext` is not defined and `splitNoteSlug` is not cleared when closing last tab).

- [ ] **Step 3: Implement `ActiveNoteContext` and updated `closeTab` in `web/src/stores/workspace-store.ts`**

- Import `BacklinkItem`, `HeadingItem`, `ObsidianNote`, `OutgoingLinkItem`, `UnlinkedMentionItem` from `@/lib/obsidian/types`.
- Add `ActiveNoteContext`, `EMPTY_ACTIVE_NOTE_CONTEXT`, `activeNoteContext`, and `setActiveNoteContext` to `WorkspaceState` (excluded from `partialize`).
- In `closeTab`: when `nextTabs.length === 0`, `set({ openTabs: nextTabs, globalGraphActive: false, splitNoteSlug: null })` and return `null`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: PASS

---

### Task 2: `TabBar` Empty Tabs Support

**Files:**
- Modify: `web/src/components/layout/tab-bar.tsx`
- Test: `web/tests/components/layout/tab-bar.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaceStore` (`openTabs`, `closeTab`, `splitNoteSlug`, `globalGraphActive`)
- `TabBarProps`: `{ currentSlug: string; currentTitle: string; notes: NoteSummary[] }`

- [ ] **Step 1: Write failing tests in `web/tests/components/layout/tab-bar.test.tsx`**

Add tests verifying:
1. When `mounted` (in jsdom) and `openTabs` is `[]`, `TabBar` renders zero tab items (does not fall back to `currentSlug`) and disables the Split Right button.
2. Clicking the close (`×`) button on the last open tab empties `openTabs` and does not call `router.push`.

```tsx
  it("renders no tabs and disables split view when all tabs are closed", () => {
    useWorkspaceStore.setState({ openTabs: [] });

    render(
      <TabBar
        currentSlug="alpha"
        currentTitle="Alpha"
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    expect(screen.queryByRole("link", { name: "Alpha" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Split right" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("closes the last tab without navigating", () => {
    useWorkspaceStore.setState({
      openTabs: [{ slug: "alpha", title: "Alpha" }],
    });

    render(
      <TabBar
        currentSlug="alpha"
        currentTitle="Alpha"
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Close Alpha" }));
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(pushMock).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run tests to verify failure**

Run: `cd web && npm test -- tests/components/layout/tab-bar.test.tsx`
Expected: FAIL (`TabBar` falls back to `[{ slug: currentSlug, title: currentTitle }]`).

- [ ] **Step 3: Update `web/src/components/layout/tab-bar.tsx`**

- Change `displayTabs` so when `mounted` is `true`, it returns `rawTabs` directly; only when `!mounted` (SSR before hydration) does it fall back to `currentSlug ? [{ slug: currentSlug, title: currentTitle }] : []`.
- Disable the Split Right button when `!isSplitOpen && (isCanvas || displayTabs.length === 0)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/components/layout/tab-bar.test.tsx`
Expected: PASS

---

### Task 3: `EmptyTabState` Component & `WorkspaceShell` Integration

**Files:**
- Create: `web/src/components/layout/empty-tab-state.tsx`
- Modify: `web/src/components/layout/workspace-shell.tsx`
- Test: `web/tests/components/layout/workspace-shell-empty.test.tsx`
- Modify: `web/tests/components/layout/workspace-shell-mobile.test.tsx`
- Modify: `web/tests/components/layout/workspace-shell-split.test.tsx`

**Interfaces:**
- Produces in `web/src/components/layout/empty-tab-state.tsx`:
  - `export function EmptyTabState()` — renders `"No file is open"`, hint to select a note from the sidebar, `"Open Quick Switcher"` button (`setCommandOpen(true)`), and `"Open Graph View"` button (`openGlobalGraphTab()`).
- Produces in `web/src/components/layout/workspace-shell.tsx`:
  - `export interface WorkspaceShellProps { tree: TreeNode[]; notes: NoteSummary[]; tagTree: TagTreeNode[]; graph: GraphData; children: React.ReactNode; }`
  - Consumes `activeNoteContext` from `useWorkspaceStore`.

- [ ] **Step 1: Write failing test `web/tests/components/layout/workspace-shell-empty.test.tsx`**

Test that when `openTabs` is `[]` (after mount) inside `WorkspaceShell`:
1. `EmptyTabState` is rendered instead of `children` (`data-testid="note-child"` is not visible).
2. Clicking `"Open Quick Switcher"` sets `commandOpen` to `true`.
3. Clicking `"Open Graph View"` adds `GLOBAL_GRAPH_TAB_SLUG` to `openTabs` and activates `globalGraphActive`.
4. `StatusBar` shows `0 backlinks`, `0 words`, `0 characters`.

- [ ] **Step 2: Run test to verify failure**

Run: `cd web && npm test -- tests/components/layout/workspace-shell-empty.test.tsx`
Expected: FAIL (`EmptyTabState` does not exist yet).

- [ ] **Step 3: Implement `EmptyTabState` and refactor `WorkspaceShell`**

1. Create `web/src/components/layout/empty-tab-state.tsx` with `EmptyTabState`.
2. Update `web/src/components/layout/workspace-shell.tsx`:
   - Remove per-note props (`currentNote`, `headings`, `backlinks`, `unlinkedMentions`, `outgoingLinks`) from `WorkspaceShellProps`.
   - Read `activeNoteContext` and `openTabs` from `useWorkspaceStore`.
   - Compute `isWorkspaceEmpty = mounted && validOpenTabs.length === 0`.
   - When `isWorkspaceEmpty`, pass empty note context (`currentSlug = ""`, `wordCount = 0`, `charCount = 0`, `headings = []`, `backlinks = []`, `unlinkedMentions = []`, `outgoingLinks = []`, `MobileHeader` title `"Brainspace"`) and render `<EmptyTabState />` in the center pane.
3. Update `workspace-shell-mobile.test.tsx` and `workspace-shell-split.test.tsx` to remove the old per-note props from `<WorkspaceShell>` and seed `activeNoteContext` / `openTabs` in `beforeEach`.

- [ ] **Step 4: Run all `workspace-shell` tests to verify pass**

Run: `cd web && npm test -- tests/components/layout/workspace-shell-empty.test.tsx tests/components/layout/workspace-shell-mobile.test.tsx tests/components/layout/workspace-shell-split.test.tsx`
Expected: PASS

---

### Task 4: Re-open Note from Empty State (Same-URL Navigation Triggers)

**Files:**
- Modify: `web/src/components/layout/file-explorer.tsx`
- Modify: `web/src/components/search/quick-switcher.tsx`
- Modify: `web/src/components/obsidian/graph-view.tsx`
- Test: `web/tests/components/search/quick-switcher.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaceStore.getState().syncActiveNote(slug, title)`

- [ ] **Step 1: Write failing test in `web/tests/components/search/quick-switcher.test.tsx`**

Verify that selecting a note in `QuickSwitcher` when `openTabs` is `[]` calls `syncActiveNote(slug, title)` so `openTabs` immediately contains `{ slug, title }` even before/without route remount.

- [ ] **Step 2: Run test to verify failure**

Run: `cd web && npm test -- tests/components/search/quick-switcher.test.tsx`
Expected: FAIL (`openTabs` remains `[]` after selecting item).

- [ ] **Step 3: Call `syncActiveNote` in `FileExplorer`, `QuickSwitcher`, and `GraphView`**

- In `web/src/components/layout/file-explorer.tsx` (`TreeItem` file `<Link>` `onClick`): when not Alt-clicking for split, call `useWorkspaceStore.getState().syncActiveNote(node.slug, node.name)`.
- In `web/src/components/search/quick-switcher.tsx` (`handleSelect`): look up note title from `notes` and call `useWorkspaceStore.getState().syncActiveNote(slug, note.title)` before `router.push(...)`.
- In `web/src/components/obsidian/graph-view.tsx` (node click navigation): call `useWorkspaceStore.getState().syncActiveNote(node.id, node.label)` before `router.push(...)`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/components/search/quick-switcher.test.tsx tests/components/obsidian/graph-view.test.tsx`
Expected: PASS

---

### Task 5: Persistent `(workspace)` Layout, `ActiveNoteSync`, and Scoped `<Suspense>`

**Files:**
- Create: `web/src/components/obsidian/active-note-sync.tsx`
- Modify: `web/src/components/obsidian/vault-page.tsx`
- Create: `web/src/app/(workspace)/layout.tsx`
- Create/Move: `web/src/app/(workspace)/page.tsx` (remove `web/src/app/page.tsx`)
- Create/Move: `web/src/app/(workspace)/notes/[[...slug]]/page.tsx` (remove `web/src/app/notes/[[...slug]]/page.tsx`)

**Interfaces:**
- Produces in `web/src/components/obsidian/active-note-sync.tsx`:
  - `export function ActiveNoteSync(props: ActiveNoteContext)` — updates `setActiveNoteContext(props)` and calls `syncActiveNote(props.currentNote.slug, props.currentNote.title)` when `props.currentNote?.slug` is non-empty.
- Consumes in `web/src/app/(workspace)/layout.tsx`:
  - `getCachedVaultIndex`, `toNoteSummaries` from `@/components/obsidian/vault-page`
  - `WorkspaceShell` from `@/components/layout/workspace-shell`

- [ ] **Step 1: Export `toNoteSummaries` and `EMPTY_VAULT_NOTE` (if needed) and create `web/src/components/obsidian/active-note-sync.tsx`**

`ActiveNoteSync` renders `null` and runs `useEffect` to sync `activeNoteContext` and `syncActiveNote`.

- [ ] **Step 2: Update `web/src/components/obsidian/vault-page.tsx`**

Remove `<WorkspaceShell>` wrapper from all three return branches (canvas, empty vault, note); instead return:
```tsx
<>
  <ActiveNoteSync ... />
  {/* CanvasViewer | empty-vault message | NoteReader */}
</>
```

- [ ] **Step 3: Create `web/src/app/(workspace)/layout.tsx` and move `page.tsx` + `notes/[[...slug]]/page.tsx` into `(workspace)/`**

- `web/src/app/(workspace)/layout.tsx` fetches `getCachedVaultIndex()` and renders `<WorkspaceShell tree={index.tree} notes={notes} tagTree={index.tagTree} graph={index.graph}>{children}</WorkspaceShell>`.
- Both `page.tsx` and `notes/[[...slug]]/page.tsx` inside `(workspace)/` use an inline `<Suspense>` fallback (`flex h-full min-h-[240px] items-center justify-center text-sm text-muted-foreground`) instead of `h-dvh`.
- Remove the old `web/src/app/page.tsx` and `web/src/app/notes/[[...slug]]/page.tsx` so routes do not conflict.

- [ ] **Step 4: Run full test suite, typecheck, and production build**

Run:
1. `cd web && npm test`
2. `cd web && npx tsc --noEmit`
3. `cd web && npm run build`

Expected: All tests PASS, zero TypeScript errors, and `next build` succeeds with static params generated for `/` and `/notes/[[...slug]]`.
