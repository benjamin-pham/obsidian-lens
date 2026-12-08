# Phase 3: Multi-tab Bar, History & Split View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an Obsidian-style desktop `TabBar` (open/close/pin tabs + Back/Forward history) and a resizable `SplitPane` (opened via Split Right or `Alt + Click`, reusing `GET /api/notes/[...slug]` and `NoteReader`).

**Architecture:** Keep the primary Reading Pane synced 1-1 with Next.js App Router (`/notes/[...slug]`) while `useWorkspaceStore` tracks persisted `openTabs`, `splitNoteSlug`, and transient `historyStack`/`historyIndex`. Extend `NoteApiResponse` with `filePath`, `frontmatter`, `wordCount`, and `charCount` so `SplitPane` fetches via `fetchNotePreview` (LRU cache) and renders the full `NoteReader` component.

**Tech Stack:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS v4, `shadcn/ui`, Zustand v5, `react-resizable-panels`, Vitest (`web/tests/`).

**Spec:** [2026-12-08-phase3-tabs-history-split-view-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-08-phase3-tabs-history-split-view-design.md)

## Global Constraints

- **URL-backed primary pane:** Primary note navigation stays on Next.js App Router (`/notes/[...slug]`) with full SSR and URL shareability.
- **Mobile-first:** `TabBar` and `SplitPane` are desktop-only (`>= 768px`); mobile stays single-column.
- **Test location:** All tests live in `web/tests/` importing via `@/...`.
- **Verification commands:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build` inside `web/`.
- **Commit author:** Use `git -c user.name="Antigravity" -c user.email="agent@local"` if git identity is unset.

## Review Focus

1. **Back/Forward history preservation on `syncActiveNote`:** `goBack()` followed by `syncActiveNote(prevSlug, title)` must NOT truncate the forward history; navigating to a new note mid-history MUST truncate forward entries. *(Pinned in Task 2)*
2. **Pinned tab protection & 20-tab eviction:** `closeTab` on a pinned tab is a no-op; closing active tab returns right neighbor (else left); exceeding 20 tabs evicts the oldest unpinned tab. *(Pinned in Task 2)*
3. **Deleted/missing slugs in persisted state:** `TabBar` filters out slugs missing from `notes`; `SplitPane` renders a clean error state + Close button on 404. *(Pinned in Tasks 3 & 4)*
4. **Link interception boundaries:** Inside `SplitPane`, internal `/notes/...` links call `openSplitNote` while `#heading` anchors scroll normally; `Alt + Click` in primary `NoteReader` or `FileExplorer` opens in `SplitPane` without navigating main pane. *(Pinned in Task 4)*
5. **Hydration safety & mobile suppression:** Gate persisted `openTabs` / `splitNoteSlug` with `useMounted()` and only mount `SplitPane` when `showDesktopPanels` is true. *(Pinned in Task 5)*

## File Structure

- **Modify:**
  - `web/src/lib/obsidian/types.ts` — Add `filePath`, `frontmatter`, `wordCount`, `charCount` to `NoteApiResponse`.
  - `web/src/app/api/notes/[...slug]/route.ts` — Return those 4 fields in `NoteApiResponse`.
  - `web/src/stores/workspace-store.ts` — Add `WorkspaceTab`, `openTabs`, `splitNoteSlug`, `historyStack`, `historyIndex`, `syncActiveNote`, `closeTab`, `togglePinTab`, `closeOtherTabs`, `goBack`, `goForward`, `openSplitNote`, `closeSplitNote`.
  - `web/src/components/obsidian/note-reader.tsx` — Add optional `onInternalLinkClick?: (slug: string) => void` and `Alt + Click` support for internal wikilinks.
  - `web/src/components/layout/file-explorer.tsx` — Support `Alt + Click` on file links to call `openSplitNote(node.slug)`.
  - `web/src/components/layout/workspace-shell.tsx` — Call `syncActiveNote`, render `TabBar` above Reading Pane, and render nested horizontal `ResizablePanelGroup` with `SplitPane` when `splitNoteSlug` is active on desktop.
- **Create:**
  - `web/src/components/layout/tab-bar.tsx` — Desktop tab bar with Back/Forward, Pin/Unpin, Close, middle-click close, and Split Right toggle.
  - `web/src/components/obsidian/split-pane.tsx` — Resizable secondary note pane reusing `fetchNotePreview` + `NoteReader`.
  - `web/tests/components/layout/tab-bar.test.tsx`
  - `web/tests/components/obsidian/split-pane.test.tsx`

---

### Task 1: Extend `NoteApiResponse` & `GET /api/notes/[...slug]`

**Files:**
- Modify: `web/src/lib/obsidian/types.ts`
- Modify: `web/src/app/api/notes/[...slug]/route.ts`
- Modify: `web/tests/app/api/notes/[...slug]/route.test.ts`
- Modify: `web/tests/lib/obsidian/note-preview-cache.test.ts` (update `makeResponsePayload` with new required fields)

**Interfaces:**
- Produces: `NoteApiResponse` with `filePath`, `frontmatter`, `wordCount`, `charCount`.

- [ ] **Step 1: Add failing assertions in `web/tests/app/api/notes/[...slug]/route.test.ts`**

Assert `json.filePath === "Projects/Ghi chú.md"`, `json.frontmatter.title === "Ghi chú dự án"`, `json.wordCount > 0`, `json.charCount > 0`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/app/api/notes/[...slug]/route.test.ts`
Expected: FAIL

- [ ] **Step 3: Update `types.ts`, `route.ts`, and `note-preview-cache.test.ts`**

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/app/api/notes/[...slug]/route.test.ts tests/lib/obsidian/note-preview-cache.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/types.ts web/src/app/api/notes/[...slug]/route.ts web/tests/app/api/notes/[...slug]/route.test.ts web/tests/lib/obsidian/note-preview-cache.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(api): include filePath, frontmatter, and stats in NoteApiResponse"
```

---

### Task 2: Extend `useWorkspaceStore` for Tabs, Pin, History Stack & Split View

**Files:**
- Modify: `web/src/stores/workspace-store.ts`
- Modify: `web/tests/stores/workspace-store.test.ts`

**Interfaces:**
- Produces: `WorkspaceTab`, `openTabs`, `splitNoteSlug`, `historyStack`, `historyIndex`, `syncActiveNote`, `closeTab`, `togglePinTab`, `closeOtherTabs`, `goBack`, `goForward`, `openSplitNote`, `closeSplitNote`.

- [ ] **Step 1: Write the failing tests in `web/tests/stores/workspace-store.test.ts`**

Cover:
1. `syncActiveNote`: adds new tabs, updates existing tab title, evicts oldest unpinned tab when exceeding 20, appends to `historyStack` and truncates forward stack on new navigation while preserving forward stack after `goBack()`.
2. `togglePinTab`: pins tab and moves pinned tabs to the front.
3. `closeTab`: refuses to close pinned tab (returns `null`); closing active tab returns right neighbor (or left if last).
4. `closeOtherTabs`: keeps target tab + all pinned tabs.
5. `openSplitNote` / `closeSplitNote` + `partialize` includes `openTabs` & `splitNoteSlug` and excludes `historyStack` & `historyIndex`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement tab, history, and split state/actions in `web/src/stores/workspace-store.ts`**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace-store.ts web/tests/stores/workspace-store.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(store): add multi-tab, pin, history stack, and split view state"
```

---

### Task 3: `TabBar` Component

**Files:**
- Create: `web/src/components/layout/tab-bar.tsx`
- Create: `web/tests/components/layout/tab-bar.test.tsx`

**Interfaces:**
- Consumes: `useWorkspaceStore` (Task 2), `NoteSummary`, `encodeNoteHref`.
- Produces: `TabBar({ currentSlug, currentTitle, notes }: TabBarProps)`.

- [ ] **Step 1: Write the failing tests in `web/tests/components/layout/tab-bar.test.tsx`**

Test:
- Renders open tabs (filtering out deleted slugs not in `notes`), Back/Forward buttons disabled appropriately and calling `router.push` on click.
- Pin/Unpin button toggles `pinned` and hides close button when pinned.
- Closing active tab navigates to neighbor slug via `router.push`.
- Split Right button toggles `openSplitNote(currentSlug)` / `closeSplitNote()`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/components/layout/tab-bar.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/components/layout/tab-bar.tsx`**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/components/layout/tab-bar.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/components/layout/tab-bar.tsx web/tests/components/layout/tab-bar.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add desktop TabBar with Back/Forward, Pin, Close, and Split Right"
```

---

### Task 4: `SplitPane` Component & `Alt + Click` / Internal Link Interception

**Files:**
- Create: `web/src/components/obsidian/split-pane.tsx`
- Modify: `web/src/components/obsidian/note-reader.tsx`
- Modify: `web/src/components/layout/file-explorer.tsx`
- Create: `web/tests/components/obsidian/split-pane.test.tsx`

**Interfaces:**
- Consumes: `fetchNotePreview`, `NoteApiResponse` (Task 1), `NoteReader`, `openSplitNote`/`closeSplitNote` (Task 2).
- Produces: `SplitPane({ slug, notes }: SplitPaneProps)` and `NoteReader`'s `onInternalLinkClick?: (slug: string) => void` + `Alt + Click`.

- [ ] **Step 1: Write the failing tests in `web/tests/components/obsidian/split-pane.test.tsx`**

Test:
- Fetches note via `fetchNotePreview` and renders title + prose HTML inside `NoteReader`.
- Clicking an internal `/notes/...` link inside `SplitPane` calls `openSplitNote(targetSlug)` instead of navigating the main pane.
- Clicking **Open in main** calls `router.push(encodeNoteHref(slug))` and `closeSplitNote()`; clicking **Close** calls `closeSplitNote()`.
- Shows error state + Close button when `fetchNotePreview` rejects.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/components/obsidian/split-pane.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `SplitPane`, update `NoteReader` (`onInternalLinkClick` + `Alt + Click`), and update `FileExplorer` (`Alt + Click`)**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/components/obsidian/split-pane.test.tsx tests/components/obsidian/hover-preview.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/components/obsidian/split-pane.tsx web/src/components/obsidian/note-reader.tsx web/src/components/layout/file-explorer.tsx web/tests/components/obsidian/split-pane.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add SplitPane and Alt+Click split navigation in NoteReader and FileExplorer"
```

---

### Task 5: Wire `TabBar`, `SplitPane`, & `syncActiveNote` into `WorkspaceShell` + Full Verification

**Files:**
- Modify: `web/src/components/layout/workspace-shell.tsx`

**Interfaces:**
- Consumes: `TabBar` (Task 3), `SplitPane` (Task 4), `syncActiveNote` & `splitNoteSlug` (Task 2).
- Produces: Complete Phase 3 desktop multi-tab + split view workspace.

- [ ] **Step 1: Update `web/src/components/layout/workspace-shell.tsx`**

- Call `syncActiveNote(currentNote.slug, currentNote.title)` in `useEffect` whenever `currentNote.slug` / `currentNote.title` changes.
- Inside the center desktop `ResizablePanel id="main-content"`:
  - Render `<TabBar currentSlug={currentNote.slug} currentTitle={currentNote.title} notes={notes} />` at the top.
  - Below `TabBar`: if `splitNoteSlug` is set (and `mounted`), render a nested `<ResizablePanelGroup orientation="horizontal">` with `<main id="workspace-main-scroll">` on the left (`defaultSize="50%" minSize="30%"`), `<ResizableHandle />`, and `<SplitPane slug={splitNoteSlug} notes={notes} />` on the right (`defaultSize="50%" minSize="25%"`). Otherwise render `<main id="workspace-main-scroll">` full width.

- [ ] **Step 2: Run full test suite, linter, TypeScript check, and production build**

Run:
```bash
cd web && npm test && npm run lint && npx tsc --noEmit && npm run build
```
Expected: All Vitest tests PASS, ESLint exits 0, `tsc --noEmit` exits 0, Next.js production build succeeds.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/layout/workspace-shell.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): wire TabBar, SplitPane, and tab/history sync into WorkspaceShell"
```
