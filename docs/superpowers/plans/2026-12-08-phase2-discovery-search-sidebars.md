# Phase 2: Discovery, Full-text Search, Sidebars & Graph Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add full Obsidian Desktop discovery capabilities to `web/`: Full-text Search (`GET /api/search` + Left Sidebar Search tab + `Ctrl/Cmd+Shift+F`), Bookmarks, Outgoing Links, Unlinked Mentions, hierarchical Tag Pane, and Graph View filters/depth controls.

**Architecture:** Compute `outgoingLinksBySlug`, `unlinkedMentionsBySlug`, `tagTree`, and `GraphNode.tags`/`folder` server-side inside `buildVaultIndex`. Expose `GET /api/search` backed by pure search/query-parser functions in `src/lib/obsidian/search.ts`. Upgrade Left Sidebar (`Files` / `Search` / `Bookmarks`) and Right Sidebar (`Outline` / `Local Graph` / `Backlinks` / `Outgoing` / `Tags`) backed by Zustand, and add pure client-side Graph filtering (`graph-filter.ts`) to `GraphView`.

**Tech Stack:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS v4, `shadcn/ui` (`@base-ui/react`), Zustand v5, `react-force-graph-2d`, Vitest (`web/tests/`).

**Spec:** [2026-12-08-phase2-discovery-search-sidebars-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-08-phase2-discovery-search-sidebars-design.md)

## Global Constraints

- **Server-first Search & Discovery:** Never send raw vault Markdown bodies to the browser on page load; Full-text Search runs via `GET /api/search`.
- **100% pure Obsidian syntax compatibility:** Never expose `draft: true` notes or `%%comment%%` content in Search, Unlinked Mentions, or Tag Pane; use `Object.hasOwn` for all slug map lookups.
- **Test location:** All tests live in `web/tests/` (mirroring `web/src/`), importing via `@/...`.
- **Verification commands:** Run `npm test`, `npm run lint`, `npx tsc --noEmit`, and `npm run build` inside `web/`.
- **Commit author:** Use `git -c user.name="Antigravity" -c user.email="agent@local"` if git identity is unset.

## Review Focus

1. **Unlinked Mentions false positives:** Titles/aliases `< 3` chars must be skipped; `"React"` must not match `"Reaction"` (Unicode word boundary); mentions inside `[[wikilinks]]`, code blocks, inline code, URLs, or `%%comments%%` must be ignored. *(Pinned in Task 1)*
2. **Tag Tree double-counting:** A note with both `#dev/nextjs` and `#dev/react` must count as `1` unique note on parent node `dev`. *(Pinned in Task 1)*
3. **Search query semantics & safety:** `"exact phrase"` matches exact phrase, `tag:#dev` matches `#dev` and `#dev/nextjs` (not `#devops`), `%%comments%%` and `draft: true` notes never match. *(Pinned in Task 2)*
4. **Graph filter link shapes & orphan protection:** Handle both string and `{ id }` link endpoints (post-ForceGraph mutation); `showOrphans: false` never hides `currentSlug` in Local Graph. *(Pinned in Task 3)*
5. **SearchPanel abort & Bookmarks stale slugs:** Rapid typing aborts stale fetches via `AbortController`; deleted slugs in `bookmarkedSlugs` are ignored cleanly by `BookmarksPanel`. *(Pinned in Task 5)*

## File Structure

- **Modify:**
  - `web/src/lib/obsidian/types.ts` — Add `OutgoingLinkItem`, `UnlinkedMentionItem`, `TagTreeNode`, `SearchMatch`, `SearchResultItem`, `SearchApiResponse`; extend `GraphNode` (`tags`, `folder`) and `VaultIndex`.
  - `web/src/lib/obsidian/vault.ts` — Compute `outgoingLinksBySlug`, `unlinkedMentionsBySlug`, `tagTree`, `GraphNode.tags`/`folder`; export `getOutgoingLinksForSlug`, `getUnlinkedMentionsForSlug`.
  - `web/src/stores/workspace-store.ts` — Add `leftPanelTab`, extend `rightPanelTab` (5 tabs), add `bookmarkedSlugs`, `searchQuery`, `setLeftPanelTab`, `setSearchQuery`, `openSearchWithQuery`, `toggleBookmark`.
  - `web/src/components/layout/right-sidebar.tsx` — Upgrade to 5 icon tabs (`Outline`, `Local Graph`, `Backlinks` [Linked + Unlinked], `Outgoing`, `Tags`).
  - `web/src/components/layout/workspace-shell.tsx` — Replace `FileExplorer` with `LeftSidebar` (desktop + mobile sheet), pass discovery props to `RightSidebar`, handle `Ctrl/Cmd + Shift + F`.
  - `web/src/components/obsidian/graph-view.tsx` — Add `mode?: "global" | "local"` and overlay filter/depth controls using `graph-filter.ts`.
  - `web/src/components/obsidian/note-reader.tsx` — Add Bookmark star button in header; switch `#tag` clicks to `openSearchWithQuery("tag:#" + tag)`.
  - `web/src/components/obsidian/note-properties.tsx` — Switch `#tag` clicks to `openSearchWithQuery("tag:#" + tag)`.
  - `web/src/components/obsidian/vault-page.tsx` — Pass `outgoingLinks`, `unlinkedMentions`, `tagTree` to `WorkspaceShell`.
- **Create:**
  - `web/src/lib/obsidian/search.ts` — `parseSearchQuery` and `searchVault`.
  - `web/src/app/api/search/route.ts` — `createSearchGetHandler` and `GET`.
  - `web/src/lib/obsidian/graph-filter.ts` — `getLocalGraphWithDepth` and `filterGraphData`.
  - `web/src/components/search/search-panel.tsx` — Debounced Full-text Search panel with highlighted matches.
  - `web/src/components/layout/bookmarks-panel.tsx` — Bookmarks list panel.
  - `web/src/components/layout/left-sidebar.tsx` — 3-tab Left Sidebar (`Files` / `Search` / `Bookmarks`).
  - `web/src/components/obsidian/outgoing-links-list.tsx` — Resolved & unresolved outgoing links.
  - `web/src/components/obsidian/tag-pane.tsx` — Collapsible hierarchical Tag Pane with sort toggle.
  - Tests in `web/tests/lib/obsidian/search.test.ts`, `web/tests/app/api/search/route.test.ts`, `web/tests/lib/obsidian/graph-filter.test.ts`, `web/tests/components/search/search-panel.test.tsx`, `web/tests/components/obsidian/tag-pane.test.tsx`, `web/tests/components/layout/bookmarks-panel.test.tsx` (plus updates to existing `vault.test.ts`, `parser.test.ts`, `workspace-store.test.ts`).

---

### Task 1: Discovery Types & Vault Indexer

**Files:**
- Modify: `web/src/lib/obsidian/types.ts`
- Modify: `web/src/lib/obsidian/vault.ts`
- Modify: `web/tests/lib/obsidian/vault.test.ts`
- Modify: `web/tests/lib/obsidian/parser.test.ts` (update `makeIndex` helper with new `VaultIndex` fields)

**Interfaces:**
- Produces:
  - `OutgoingLinkItem`, `UnlinkedMentionItem`, `TagTreeNode`, `SearchMatch`, `SearchResultItem`, `SearchApiResponse` in `types.ts`.
  - `GraphNode` gains `tags: string[]`, `folder: string`.
  - `VaultIndex` gains `outgoingLinksBySlug`, `unlinkedMentionsBySlug`, `tagTree`.
  - `getOutgoingLinksForSlug(index, slug)` & `getUnlinkedMentionsForSlug(index, slug)` in `vault.ts`.

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/vault.test.ts`**

Add tests for:
1. `outgoingLinksBySlug`: records resolved links (`targetSlug`, `targetTitle`, `resolved: true`) and unresolved links (`resolved: false`), deduplicated, skipping `#heading`-only self links.
2. `unlinkedMentionsBySlug`: matches title & aliases (`>= 3` chars) case-insensitively on Unicode word boundaries (`"React"` does NOT match `"Reaction"`), ignores `[[React]]`, code blocks, inline code, URLs, and `%%comments%%`, skips short titles (`"AI"`).
3. `tagTree`: builds nested hierarchy (`dev` → `dev/nextjs`, `dev/react`) with unique note `count` (a note with both `#dev/nextjs` and `#dev/react` counts as `1` on `dev`).
4. `GraphNode` carries `tags` and `folder`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/lib/obsidian/vault.test.ts`
Expected: FAIL

- [ ] **Step 3: Update `types.ts`, `vault.ts`, and `makeIndex` in `web/tests/lib/obsidian/parser.test.ts`**

- Add the new interfaces and `VaultIndex` / `GraphNode` fields in `web/src/lib/obsidian/types.ts`.
- Implement `outgoingLinksBySlug`, `unlinkedMentionsBySlug`, `tagTree`, `GraphNode.tags`/`folder`, `getOutgoingLinksForSlug`, and `getUnlinkedMentionsForSlug` in `web/src/lib/obsidian/vault.ts`.
- Update `makeIndex` in `web/tests/lib/obsidian/parser.test.ts` to include empty defaults for the new `VaultIndex` fields.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/vault.test.ts tests/lib/obsidian/parser.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/types.ts web/src/lib/obsidian/vault.ts web/tests/lib/obsidian/vault.test.ts web/tests/lib/obsidian/parser.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(obsidian): compute outgoing links, unlinked mentions, tag tree, and graph node metadata"
```

---

### Task 2: Full-text Search Engine & `GET /api/search`

**Files:**
- Create: `web/src/lib/obsidian/search.ts`
- Create: `web/src/app/api/search/route.ts`
- Create: `web/tests/lib/obsidian/search.test.ts`
- Create: `web/tests/app/api/search/route.test.ts`

**Interfaces:**
- Consumes: `VaultIndex`, `SearchApiResponse`, `SearchResultItem`, `SearchMatch`, `stripObsidianComments`.
- Produces:
  - `parseSearchQuery(rawQuery: string): { tagFilters: string[]; pathFilters: string[]; terms: string[] }`
  - `searchVault(index: VaultIndex, rawQuery: string, limit?: number): SearchApiResponse`
  - `createSearchGetHandler(vaultDir?: string)` & `GET` in `web/src/app/api/search/route.ts`.

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/search.test.ts` and `web/tests/app/api/search/route.test.ts`**

- `search.test.ts`:
  - `parseSearchQuery('tag:#dev path:projects "exact phrase" nextjs')` parses `tagFilters: ["dev"]`, `pathFilters: ["projects"]`, `terms: ["exact phrase", "nextjs"]`.
  - `searchVault` matches `tag:#dev` against `#dev` and `#dev/nextjs` (NOT `#devops`), applies AND across multiple terms, ranks title/alias matches above body matches, returns accurate `matchStart`/`matchEnd` slice offsets, ignores `%%comments%%`.
- `route.test.ts`:
  - `GET /api/search?q=obsidian` returns 200 with `SearchApiResponse`; empty `q` returns empty results; `draft: true` notes never appear.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd web && npm test -- tests/lib/obsidian/search.test.ts tests/app/api/search/route.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `search.ts` and `route.ts`**

- Implement `parseSearchQuery` and `searchVault` in `web/src/lib/obsidian/search.ts`.
- Implement `createSearchGetHandler` and `GET` in `web/src/app/api/search/route.ts` with `Cache-Control: no-store` (dev) / `public, max-age=30` (prod).

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/search.test.ts tests/app/api/search/route.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/search.ts web/src/app/api/search/route.ts web/tests/lib/obsidian/search.test.ts web/tests/app/api/search/route.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(search): add Obsidian full-text search engine and /api/search route"
```

---

### Task 3: Graph Filter & BFS Depth Engine

**Files:**
- Create: `web/src/lib/obsidian/graph-filter.ts`
- Create: `web/tests/lib/obsidian/graph-filter.test.ts`

**Interfaces:**
- Consumes: `GraphData`, `GraphNode`, `GraphLink`.
- Produces:
  - `GraphFilterOptions`: `{ searchQuery: string; showOrphans: boolean; showLabels: boolean; depth?: 1 | 2 | 3 }`
  - `getLocalGraphWithDepth(graph: GraphData, currentSlug: string | undefined, depth: 1 | 2 | 3): GraphData`
  - `filterGraphData(graph: GraphData, options: Pick<GraphFilterOptions, "searchQuery" | "showOrphans">, currentSlug?: string): GraphData`

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/graph-filter.test.ts`**

Test:
1. `getLocalGraphWithDepth` on chain `A -> B -> C -> D` returns `{A, B}` at depth 1, `{A, B, C}` at depth 2, `{A, B, C, D}` at depth 3, and works when `link.source`/`link.target` are mutated `{ id }` objects.
2. `filterGraphData` filters by `#tag` (including nested `#dev/nextjs` for `#dev`) and by plain text on `title`/`slug`/`tags`.
3. `showOrphans: false` removes degree-0 nodes globally, while keeping `currentSlug` when provided in Local Graph mode.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/lib/obsidian/graph-filter.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/lib/obsidian/graph-filter.ts`**

- Normalize link endpoint IDs via helper `getEndpointId(endpoint: string | { id: string }): string`.
- Implement BFS `getLocalGraphWithDepth` and `filterGraphData`.

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/graph-filter.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/graph-filter.ts web/tests/lib/obsidian/graph-filter.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(graph): add pure BFS local graph depth and graph filter helpers"
```

---

### Task 4: Extend Workspace Store for Phase 2 Sidebars & Bookmarks

**Files:**
- Modify: `web/src/stores/workspace-store.ts`
- Modify: `web/tests/stores/workspace-store.test.ts`

**Interfaces:**
- Produces (on `useWorkspaceStore`):
  - `LeftPanelTab = "files" | "search" | "bookmarks"`
  - `RightPanelTab = "outline" | "graph" | "backlinks" | "outgoing" | "tags"`
  - Persisted: `leftPanelTab`, `bookmarkedSlugs: string[]`
  - Transient: `searchQuery: string`
  - Actions: `setLeftPanelTab(tab)`, `setSearchQuery(query)`, `openSearchWithQuery(query)`, `toggleBookmark(slug)`.

- [ ] **Step 1: Write the failing tests in `web/tests/stores/workspace-store.test.ts`**

Test `setLeftPanelTab`, 5-tab `setRightPanelTab`, `toggleBookmark` add/remove + persistence in `partialize`, and `openSearchWithQuery` (opens left sidebar, switches to `"search"`, sets `searchQuery`, excludes `searchQuery` from `partialize`).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement store extensions in `web/src/stores/workspace-store.ts`**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/stores/workspace-store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace-store.ts web/tests/stores/workspace-store.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(store): add left panel tabs, 5 right tabs, bookmarks, and search query state"
```

---

### Task 5: Left Sidebar (`Files` / `Search` / `Bookmarks`), `SearchPanel`, & `BookmarksPanel`

**Files:**
- Create: `web/src/components/search/search-panel.tsx`
- Create: `web/src/components/layout/bookmarks-panel.tsx`
- Create: `web/src/components/layout/left-sidebar.tsx`
- Create: `web/tests/components/search/search-panel.test.tsx`
- Create: `web/tests/components/layout/bookmarks-panel.test.tsx`

**Interfaces:**
- Consumes: `SearchApiResponse`, `NoteSummary`, `TreeNode`, `useWorkspaceStore` (Tasks 2 & 4).
- Produces:
  - `SearchPanel({ onNavigate?: () => void })`
  - `BookmarksPanel({ notes: NoteSummary[]; currentSlug?: string; onNavigate?: () => void })`
  - `LeftSidebar({ tree: TreeNode[]; notes: NoteSummary[]; currentSlug?: string; onNavigate?: () => void })`

- [ ] **Step 1: Write the failing tests in `web/tests/components/search/search-panel.test.tsx` and `web/tests/components/layout/bookmarks-panel.test.tsx`**

- `search-panel.test.tsx`: debounces 200ms before calling `/api/search?q=...`, aborts previous in-flight request when query changes, renders highlighted `<mark>` match excerpts.
- `bookmarks-panel.test.tsx`: renders only bookmarked slugs that still exist in `notes`, removes bookmark on click.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd web && npm test -- tests/components/search/search-panel.test.tsx tests/components/layout/bookmarks-panel.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `SearchPanel`, `BookmarksPanel`, and `LeftSidebar`**

- `SearchPanel`: controlled by `searchQuery` in `useWorkspaceStore`, 200ms debounce, `AbortController`, `<mark class="obsidian-highlight">` using `matchStart`/`matchEnd`, `Collapsible` per-note results.
- `BookmarksPanel`: joins `bookmarkedSlugs` against `notes` (skipping deleted slugs), link to note + remove button.
- `LeftSidebar`: 3-tab `Tabs` (`files`, `search`, `bookmarks`) with icons + tooltips.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/components/search/search-panel.test.tsx tests/components/layout/bookmarks-panel.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/components/search/search-panel.tsx web/src/components/layout/bookmarks-panel.tsx web/src/components/layout/left-sidebar.tsx web/tests/components/search/search-panel.test.tsx web/tests/components/layout/bookmarks-panel.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add LeftSidebar with SearchPanel and BookmarksPanel"
```

---

### Task 6: Right Sidebar 5 Tabs (`OutgoingLinksList`, `UnlinkedMentions`, `TagPane`) & Unified `#tag` Click

**Files:**
- Create: `web/src/components/obsidian/outgoing-links-list.tsx`
- Create: `web/src/components/obsidian/tag-pane.tsx`
- Modify: `web/src/components/layout/right-sidebar.tsx`
- Modify: `web/src/components/obsidian/note-reader.tsx`
- Modify: `web/src/components/obsidian/note-properties.tsx`
- Create: `web/tests/components/obsidian/tag-pane.test.tsx`

**Interfaces:**
- Consumes: `OutgoingLinkItem`, `UnlinkedMentionItem`, `TagTreeNode`, `openSearchWithQuery`, `toggleBookmark` (Tasks 1 & 4).
- Produces:
  - `OutgoingLinksList({ outgoingLinks, onNavigate })`
  - `TagPane({ tagTree, onNavigate })`
  - `RightSidebar` upgraded to 5 tabs (`outline`, `graph`, `backlinks` [Linked + Unlinked], `outgoing`, `tags`).

- [ ] **Step 1: Write the failing test in `web/tests/components/obsidian/tag-pane.test.tsx`**

Test: renders nested `TagTreeNode[]` with counts, toggles sort order (`A–Z` vs `Count`), and clicking a tag calls `openSearchWithQuery("tag:#dev/nextjs")`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/components/obsidian/tag-pane.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `OutgoingLinksList`, `TagPane`, update `RightSidebar`, `NoteReader`, and `NoteProperties`**

- `OutgoingLinksList`: groups into `Links (N)` (clickable `<Link>`) and `Unresolved (M)` (muted non-link items).
- `TagPane`: recursive collapsible tag tree with count badges, sort toggle (`alpha` / `count`), click calls `openSearchWithQuery("tag:#" + node.fullTag)`.
- `RightSidebar`: 5 icon+tooltip tabs (`Outline`, `Graph`, `Backlinks` with Collapsible Linked + Unlinked Mentions, `Outgoing`, `Tags`); pass `mode="local"` to `GraphView`.
- `NoteReader`: add Bookmark star toggle button next to `<h1>` (`toggleBookmark(note.slug)`); update `#tag` badge & inline `#tag` click handlers to call `openSearchWithQuery("tag:#" + tag)`.
- `NoteProperties`: update `#tag` click handler to call `openSearchWithQuery("tag:#" + tag)`.

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/components/obsidian/tag-pane.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/components/obsidian/outgoing-links-list.tsx web/src/components/obsidian/tag-pane.tsx web/src/components/layout/right-sidebar.tsx web/src/components/obsidian/note-reader.tsx web/src/components/obsidian/note-properties.tsx web/tests/components/obsidian/tag-pane.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add 5-tab RightSidebar (Outgoing, Unlinked, TagPane) and unified tag search"
```

---

### Task 7: Graph View Filters/Depth UI, `WorkspaceShell` & `VaultNotePage` Wiring + Full Verification

**Files:**
- Modify: `web/src/components/obsidian/graph-view.tsx`
- Modify: `web/src/components/layout/workspace-shell.tsx`
- Modify: `web/src/components/obsidian/vault-page.tsx`

**Interfaces:**
- Consumes: `getLocalGraphWithDepth`, `filterGraphData` (Task 3), `LeftSidebar` (Task 5), `RightSidebar` 5 tabs (Task 6).
- Produces: Complete Phase 2 Discovery UI wired end-to-end with `Ctrl/Cmd + Shift + F` shortcut and Graph settings overlay.

- [ ] **Step 1: Upgrade `GraphView` (`web/src/components/obsidian/graph-view.tsx`)**

- Add `mode?: "global" | "local"` prop (default `"global"`).
- Add collapsible top-right settings overlay (`SlidersHorizontal` button) with:
  - Text/`#tag` filter input
  - `Show orphans` checkbox (default `true`)
  - `Always show labels` checkbox (default `false`)
  - `Depth` selector (`1 | 2 | 3`) when `mode === "local"` (default `1`)
  - `Reset` button
- Compute displayed graph via `getLocalGraphWithDepth` (when `mode === "local"`) followed by `filterGraphData`, and render labels whenever `showLabels || globalScale >= 0.8 || isCurrent`.

- [ ] **Step 2: Wire `LeftSidebar`, `RightSidebar` props, and `Ctrl/Cmd + Shift + F` in `WorkspaceShell` & `VaultNotePage`**

- In `web/src/components/layout/workspace-shell.tsx`:
  - Add props `outgoingLinks: OutgoingLinkItem[]`, `unlinkedMentions: UnlinkedMentionItem[]`, `tagTree: TagTreeNode[]`.
  - Render `LeftSidebar` in both desktop Left Panel and mobile Left Sheet.
  - Pass `outgoingLinks`, `unlinkedMentions`, `tagTree` to `RightSidebar` (desktop + mobile sheet).
  - Pass `mode="global"` to Global Graph Dialog `GraphView`.
  - Add `keydown` listener for `(metaKey || ctrlKey) && shiftKey && key.toLowerCase() === "f"` → `openSearchWithQuery(useWorkspaceStore.getState().searchQuery)` (and on mobile open `leftSheetOpen`).
- In `web/src/components/obsidian/vault-page.tsx`:
  - Compute `outgoingLinks = getOutgoingLinksForSlug(index, note.slug)`, `unlinkedMentions = getUnlinkedMentionsForSlug(index, note.slug)`, and pass them along with `index.tagTree` to `WorkspaceShell` (and empty arrays on the empty-vault fallback).

- [ ] **Step 3: Run full test suite, linter, TypeScript check, and production build**

Run:
```bash
cd web && npm test && npm run lint && npx tsc --noEmit && npm run build
```
Expected: All Vitest tests PASS, ESLint exits 0, `tsc --noEmit` exits 0, Next.js production build succeeds.

- [ ] **Step 4: Commit**

```bash
git add web/src/components/obsidian/graph-view.tsx web/src/components/layout/workspace-shell.tsx web/src/components/obsidian/vault-page.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add GraphView filters/depth and wire Phase 2 sidebars and search shortcut"
```
