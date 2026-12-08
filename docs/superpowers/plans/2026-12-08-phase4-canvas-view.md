# Phase 4: Obsidian Canvas View (`.canvas`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add full read-only Obsidian Canvas (`.canvas`, JSON Canvas 1.0) viewing to `web/`: vault indexing, server-side Markdown/media resolution for `text`/`file`/`link`/`group` nodes, Bezier SVG edges with arrows & labels, interactive Pan/Zoom/Fit-to-view viewer, and seamless integration with File Explorer, Quick Switcher, Tab Bar, Bookmarks, and `[[Board.canvas]]` wikilinks.

**Architecture:** Extend `VaultIndex` with `canvasesBySlug` (keeping `.canvas` suffix in slugs to prevent collisions with `.md` files). Build pure geometry/color helpers (`canvas-geometry.ts`) and a server-side JSON Canvas 1.0 resolver (`canvas.ts`) reusing `parseNoteMarkdown` and section/block slicers from `parser.ts`. Render via a zero-dependency HTML + SVG `CanvasViewer` inside `WorkspaceShell` on `/notes/[[...slug]]`.

**Tech Stack:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS v4, `shadcn/ui`, `lucide-react`, Vitest (`web/tests/`).

**Spec:** [2026-12-08-phase4-canvas-view-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-08-phase4-canvas-view-design.md)

## Global Constraints

- **Zero heavy dependencies:** No `@xyflow/react` or canvas libraries; use pure TypeScript geometry + HTML/SVG + CSS transforms.
- **Security & draft safety:** Only `http://`/`https://` URLs allowed on `link` nodes; `draft: true` notes never exposed inside `file` nodes; invalid JSON handled gracefully with `invalidJson: true`.
- **Slug collision safety:** Canvas slugs retain `.canvas` (e.g. `Architecture.canvas`) and use `Object.hasOwn` lookups.
- **Test location:** All tests live in `web/tests/` importing via `@/...`.
- **Verification commands:** `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run build` inside `web/`.

## Review Focus

1. **Slug collision between `Foo.md` and `Foo.canvas`:** Both coexist in `VaultIndex`, `TreeNode[]`, `QuickSwitcher`, and `[[Foo.canvas]]` wikilinks. *(Pinned in Task 1)*
2. **Malformed JSON, invalid nodes, and orphan edges:** Corrupted `.canvas` returns `invalidJson: true`; invalid dimensions/types are skipped; orphan edges are dropped. *(Pinned in Task 3)*
3. **XSS & draft isolation:** `javascript:`/`data:` URLs in `link` nodes are rejected; `draft: true` notes in `file` nodes are not rendered. *(Pinned in Task 3)*
4. **Card scroll vs Canvas zoom & FileExplorer `Alt+Click`:** Wheel inside scrollable card does not zoom canvas; `Alt+Click` on `.canvas` in `FileExplorer` does not open a broken `SplitPane` fetch. *(Pinned in Tasks 4 & 5)*
5. **Next.js metadata & static params for `.canvas`:** `generateStaticParams` and `generateMetadata` in `notes/[[...slug]]/page.tsx` include `.canvas` slugs. *(Pinned in Task 5)*

## File Structure

- **Modify:**
  - `web/src/lib/obsidian/types.ts` — Add `CanvasSide`, `CanvasEnd`, `ObsidianCanvas`, `CanvasBounds`, `ResolvedCanvasNode`, `ResolvedCanvasEdge`, `ParsedCanvas`; add `kind?: "note" | "canvas"` to `TreeNode` & `NoteSummary`; add `canvasesBySlug` to `VaultIndex`.
  - `web/src/lib/obsidian/vault.ts` — Scan `.canvas` files, build `canvasesBySlug`, add canvas nodes to `TreeNode[]`, export `getCanvasBySlug` & `resolveCanvasLink`.
  - `web/src/lib/obsidian/parser.ts` — Export `extractHeadingSection`, `extractBlockById`, `resolveAssetPath`; resolve `[[Board.canvas]]` wikilinks in `remarkEnhanceWikiLinks`.
  - `web/src/components/obsidian/vault-page.tsx` — Include canvases in `NoteSummary[]`, render `CanvasViewer` when `noteSlug` matches a canvas.
  - `web/src/app/notes/[[...slug]]/page.tsx` — Include `.canvas` slugs in `generateStaticParams` and `generateMetadata`.
  - `web/src/components/layout/file-explorer.tsx` — Render `LayoutDashboard` icon for `kind === "canvas"`, skip `Alt+Click` split on canvas items.
  - `web/src/components/search/quick-switcher.tsx` — Render `LayoutDashboard` icon + `"Canvas"` badge for `kind === "canvas"`.
- **Create:**
  - `web/src/lib/obsidian/canvas-geometry.ts` — `resolveCanvasColor`, `computeEdgeGeometry`, `computeFitTransform`.
  - `web/src/lib/obsidian/canvas.ts` — `parseCanvasFile`.
  - `web/src/components/obsidian/canvas-viewer.tsx` — Interactive Pan/Zoom/Fit-to-view HTML+SVG Canvas Viewer.
  - Tests in `web/tests/lib/obsidian/canvas-geometry.test.ts`, `web/tests/lib/obsidian/canvas.test.ts`, `web/tests/components/obsidian/canvas-viewer.test.tsx`, plus updates to `vault.test.ts`, `parser.test.ts`, `search.test.ts`.

---

### Task 1: Canvas Types, Vault `.canvas` Indexing & `[[Board.canvas]]` Wikilinks

**Files:**
- Modify: `web/src/lib/obsidian/types.ts`
- Modify: `web/src/lib/obsidian/vault.ts`
- Modify: `web/src/lib/obsidian/parser.ts`
- Modify: `web/tests/lib/obsidian/vault.test.ts`
- Modify: `web/tests/lib/obsidian/parser.test.ts`
- Modify: `web/tests/lib/obsidian/search.test.ts` (add `canvasesBySlug: {}` to `makeIndex`)

**Interfaces:**
- Produces:
  - Canvas types in `types.ts`, `VaultIndex.canvasesBySlug`.
  - `getCanvasBySlug(index, slug)` & `resolveCanvasLink(rawTarget, index)` in `vault.ts`.
  - `extractHeadingSection`, `extractBlockById`, `resolveAssetPath` exported from `parser.ts`.

- [ ] **Step 1: Write failing tests in `web/tests/lib/obsidian/vault.test.ts` and `web/tests/lib/obsidian/parser.test.ts`**

- `vault.test.ts`: indexes `Architecture.md` and `Architecture.canvas` side-by-side without slug collision, places `Architecture.canvas` in `TreeNode[]` with `kind: "canvas"`, returns `null` for `getCanvasBySlug(index, "toString")`.
- `parser.test.ts`: `[[Flow.canvas|My Board]]` resolves to `<a href="/notes/Projects/Flow.canvas">My Board</a>` (not unresolved).

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd web && npm test -- tests/lib/obsidian/vault.test.ts tests/lib/obsidian/parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement Canvas indexing in `types.ts`, `vault.ts`, and `.canvas` wikilink resolution + exports in `parser.ts`**

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/vault.test.ts tests/lib/obsidian/parser.test.ts tests/lib/obsidian/search.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/types.ts web/src/lib/obsidian/vault.ts web/src/lib/obsidian/parser.ts web/tests/lib/obsidian/vault.test.ts web/tests/lib/obsidian/parser.test.ts web/tests/lib/obsidian/search.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(obsidian): index .canvas files in VaultIndex and resolve canvas wikilinks"
```

---

### Task 2: Canvas Geometry & Color Engine

**Files:**
- Create: `web/src/lib/obsidian/canvas-geometry.ts`
- Create: `web/tests/lib/obsidian/canvas-geometry.test.ts`

**Interfaces:**
- Consumes: `CanvasBounds`, `ResolvedCanvasEdge`, `ResolvedCanvasNode`.
- Produces:
  - `resolveCanvasColor(color?: string): { border: string; background: string; stroke: string } | null`
  - `computeEdgeGeometry(edge: ResolvedCanvasEdge, nodeMap: Map<string, ResolvedCanvasNode>): { path: string; midX: number; midY: number; x1: number; y1: number; x2: number; y2: number } | null`
  - `computeFitTransform(bounds: CanvasBounds | null, viewportWidth: number, viewportHeight: number, padding?: number): { tx: number; ty: number; scale: number }`

- [ ] **Step 1: Write failing tests in `web/tests/lib/obsidian/canvas-geometry.test.ts`**

Test:
- `resolveCanvasColor` maps presets `"1"`–`"6"` and valid hex (`#abc`, `#3b82f6`), returns `null` for invalid values (`"javascript:..."`, `"99"`).
- `computeEdgeGeometry` computes explicit sides (`right` → `left`), auto-selects sides when omitted, returns cubic Bezier path `M ... C ...` + midpoint `(midX, midY)`, returns `null` if node missing.
- `computeFitTransform` centers bounds in viewport and clamps `scale` within `[0.15, 1.5]`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/lib/obsidian/canvas-geometry.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/lib/obsidian/canvas-geometry.ts`**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/canvas-geometry.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/canvas-geometry.ts web/tests/lib/obsidian/canvas-geometry.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(canvas): add pure JSON Canvas geometry and color helpers"
```

---

### Task 3: Server-side JSON Canvas 1.0 Parser

**Files:**
- Create: `web/src/lib/obsidian/canvas.ts`
- Create: `web/tests/lib/obsidian/canvas.test.ts`

**Interfaces:**
- Consumes: `ObsidianCanvas`, `ParsedCanvas`, `VaultIndex`, `parseNoteMarkdown`, `extractHeadingSection`, `extractBlockById`, `resolveAssetPath`, `resolveWikiLink`.
- Produces: `parseCanvasFile(canvas: ObsidianCanvas, index: VaultIndex): Promise<ParsedCanvas>`.

- [ ] **Step 1: Write failing tests in `web/tests/lib/obsidian/canvas.test.ts`**

Test:
1. Parses `text` (renders Markdown HTML), `file` (`.md` with `subpath: "#Details"` slices section; `.png`/`.pdf` resolves `/api/assets/...`), `link` (keeps `https://...`, strips `javascript:alert(1)`), and `group` (sorted before other nodes).
2. Filters out edges whose `fromNode` or `toNode` is missing, defaults `fromEnd = "none"` and `toEnd = "arrow"`, computes accurate `bounds`.
3. Returns `{ nodes: [], edges: [], bounds: null, invalidJson: true }` for malformed JSON; does not expose `draft: true` notes in `file` nodes.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/lib/obsidian/canvas.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/lib/obsidian/canvas.ts`**

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/lib/obsidian/canvas.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/canvas.ts web/tests/lib/obsidian/canvas.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(canvas): implement server-side JSON Canvas 1.0 parser and resolver"
```

---

### Task 4: `CanvasViewer` Component

**Files:**
- Create: `web/src/components/obsidian/canvas-viewer.tsx`
- Create: `web/tests/components/obsidian/canvas-viewer.test.tsx`

**Interfaces:**
- Consumes: `ObsidianCanvas`, `ParsedCanvas`, `resolveCanvasColor`, `computeEdgeGeometry`, `computeFitTransform`, `encodeNoteHref`.
- Produces: `CanvasViewer({ canvas, parsed }: CanvasViewerProps)`.

- [ ] **Step 1: Write failing tests in `web/tests/components/obsidian/canvas-viewer.test.tsx`**

Test:
- Renders `group` label, `text` HTML, `file` note card with `<Link href="/notes/...">`, `link` card with external `<a target="_blank">`, SVG edge `<path>`, and edge `label`.
- Zoom In / Zoom Out / Reset 100% / Fit to view toolbar buttons update displayed zoom percentage.
- Renders error state for `invalidJson: true` and empty state for `nodes: []`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npm test -- tests/components/obsidian/canvas-viewer.test.tsx`
Expected: FAIL

- [ ] **Step 3: Implement `web/src/components/obsidian/canvas-viewer.tsx`**

- Dot-grid background synced with `(tx, ty, scale)`.
- Pointer drag pan on background; wheel zoom around cursor clamped `[0.15, 2.5]` while letting `[data-canvas-scrollable="true"]` cards scroll naturally when `scrollHeight > clientHeight` and `!ctrlKey && !metaKey`.
- Bottom-right zoom/fit toolbar.
- SVG edges layer with `<defs><marker>` arrowheads + HTML edge labels at `(midX, midY)`.

- [ ] **Step 4: Run test to verify pass**

Run: `cd web && npm test -- tests/components/obsidian/canvas-viewer.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/components/obsidian/canvas-viewer.tsx web/tests/components/obsidian/canvas-viewer.test.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add interactive HTML+SVG CanvasViewer component"
```

---

### Task 5: Integrate Canvas into Routes, `FileExplorer`, & `QuickSwitcher` + Full Verification

**Files:**
- Modify: `web/src/components/obsidian/vault-page.tsx`
- Modify: `web/src/app/notes/[[...slug]]/page.tsx`
- Modify: `web/src/components/layout/file-explorer.tsx`
- Modify: `web/src/components/search/quick-switcher.tsx`

**Interfaces:**
- Consumes: `getCanvasBySlug` (Task 1), `parseCanvasFile` (Task 3), `CanvasViewer` (Task 4).
- Produces: End-to-end `.canvas` viewing across `/notes/[...slug]`, File Explorer, Quick Switcher, TabBar, and Bookmarks.

- [ ] **Step 1: Update `VaultNotePage`, `notes/[[...slug]]/page.tsx`, `FileExplorer`, and `QuickSwitcher`**

- `vault-page.tsx`: include `canvasesBySlug` in `toNoteSummaries` (`kind: "canvas"`). When `noteSlug` matches `getCanvasBySlug(index, noteSlug)`, parse via `parseCanvasFile` and render `<CanvasViewer canvas={canvas} parsed={parsed} />` inside `WorkspaceShell` (with a canvas-backed `currentNote` descriptor).
- `page.tsx`: include `Object.keys(index.canvasesBySlug)` in `generateStaticParams` and check `getCanvasBySlug` in `generateMetadata`.
- `file-explorer.tsx`: show `LayoutDashboard` icon for `node.kind === "canvas"` and skip `Alt+Click` split-pane interception on canvas items.
- `quick-switcher.tsx`: show `LayoutDashboard` icon and subtle `Canvas` badge for `note.kind === "canvas"`.

- [ ] **Step 2: Run full test suite, linter, TypeScript check, and production build**

Run:
```bash
cd web && npm test && npm run lint && npx tsc --noEmit && npm run build
```
Expected: All Vitest tests PASS, ESLint exits 0, `tsc --noEmit` exits 0, Next.js production build succeeds.

- [ ] **Step 3: Commit**

```bash
git add web/src/components/obsidian/vault-page.tsx web/src/app/notes/[[...slug]]/page.tsx web/src/components/layout/file-explorer.tsx web/src/components/search/quick-switcher.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(web): integrate Obsidian Canvas viewing into routes, FileExplorer, and QuickSwitcher"
```
