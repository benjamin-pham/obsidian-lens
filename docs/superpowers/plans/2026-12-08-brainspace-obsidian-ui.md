# Brainspace Obsidian Web UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Next.js web application in `web/` that renders the pure Obsidian vault in `brainspace/` with an authentic Obsidian workspace layout (Ribbon, File Explorer, Reading Pane, Right Sidebar with Outline/Local Graph/Backlinks, Quick Switcher `Ctrl/Cmd + K`), Dark Mode, Zustand state management, and Mobile-first responsiveness.

**Architecture:** `brainspace/` remains an untouched, pure Obsidian Markdown vault (Single Source of Truth). `web/` is a Next.js App Router + TypeScript + Tailwind CSS + `shadcn/ui` app that indexes `../brainspace` via `src/lib/obsidian/`, parses Obsidian syntax with a `unified` (`remark`/`rehype`) pipeline instead of strict MDX, serves vault attachments securely through `/api/assets/[...path]`, and manages workspace UI state with a persisted Zustand store.

**Tech Stack:** Next.js (App Router, TypeScript), Tailwind CSS, `shadcn/ui`, Zustand, `next-themes`, `lucide-react`, `gray-matter`, `unified`, `remark-parse`, `remark-gfm`, `remark-math`, `remark-wiki-link`, `remark-obsidian-callout`, `remark-rehype`, `rehype-katex`, `rehype-pretty-code`, `shiki`, `rehype-stringify`, `mermaid`, `react-force-graph-2d`, Vitest.

**Spec:** [2026-12-08-brainspace-obsidian-ui-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-08-brainspace-obsidian-ui-design.md)

## Global Constraints

- `brainspace/` MUST remain a pure Obsidian vault with zero Node/web files inside it.
- Ignore `.obsidian/`, `.trash/`, and any hidden dot-files/folders when indexing or serving assets.
- Filter out notes with `draft: true` in frontmatter from tree, search, backlinks, graph, and public routes.
- Use `unified` (`remark`/`rehype`) rather than strict MDX so raw `{ }`, `< >`, and LaTeX in Obsidian notes never break compilation.
- Limit `![[note]]` embed recursion to a maximum depth of `2` levels.
- Enforce path traversal protection on `/api/assets/[...path]` so only files inside `brainspace/` (and outside `.obsidian/`/`.trash/`) can be read.
- Persist workspace UI preferences in `localStorage` via Zustand, excluding transient modal flags (`commandOpen`, `globalGraphOpen`).
- Mobile-first responsive layout (`< 768px` uses top bar + `Sheet` drawers; `>= 768px` uses Ribbon + `ResizablePanelGroup` 3-column Obsidian layout) with Dark/Light mode (`next-themes`).

## Review Focus

- **Duplicate filenames across folders** (e.g. `a/notes.md` and `b/notes.md`): full-path wikilink `[[b/notes]]` must resolve to `b/notes`, while ambiguous short `[[notes]]` resolves deterministically without crashing.
- **Unicode / Vietnamese filenames and spaces** (e.g. `Ghi chú lập trình.md`): slugs and wikilink matching must handle UTF-8, spaces, and URL encoding cleanly.
- **Embed cycles (`A.md` embeds `![[B]]` and `B.md` embeds `![[A]]`)**: parser must halt at depth `2` and render a cycle/depth notice instead of hanging.
- **Path traversal & `.obsidian` leakage** (e.g. `/api/assets/..%2F.obsidian%2Fapp.json` or `/api/assets/..%2Fweb%2Fpackage.json`): asset route must reject with `403`/`404` and never read outside `brainspace/`.
- **Hydration mismatch with persisted Zustand + `next-themes`**: initial SSR render must not throw React hydration warnings when `localStorage` differs from default store state.

---

### Task 1: Project Scaffolding (`web/`), `shadcn/ui` & Test Setup

**Files:**
- Create: `web/package.json`
- Create: `web/vitest.config.ts`
- Create: `web/src/app/layout.tsx`
- Create: `web/src/app/globals.css`
- Create: `web/src/components/theme-provider.tsx`
- Create: `web/src/components/ui/*` (via `shadcn` CLI: `resizable`, `tabs`, `sheet`, `command`, `scroll-area`, `collapsible`, `badge`, `button`, `tooltip`, `dialog`, `input`)
- Test: `web/src/lib/__tests__/smoke.test.ts`

**Interfaces:**
- Consumes: none
- Produces: Next.js App Router project in `web/`, Tailwind + `shadcn/ui` base components, `ThemeProvider` (`next-themes`), and Vitest test runner (`npm test` in `web/`).

- [ ] **Step 1: Scaffold Next.js app in `web/`**
  Run `npx create-next-app@latest web --typescript --tailwind --eslint --app --src-dir --import-alias "@/*" --yes` from repo root.
  Expected: `web/package.json` and `web/src/app/` created without errors.

- [ ] **Step 2: Initialize `shadcn/ui` and add required UI components**
  In `web/`, run `npx shadcn@latest init -d` and `npx shadcn@latest add resizable tabs sheet command scroll-area collapsible badge button tooltip dialog input`.
  Expected: `web/src/components/ui/` contains all listed components.

- [ ] **Step 3: Install core dependencies and Vitest**
  In `web/`, run:
  `npm install zustand next-themes lucide-react gray-matter unified remark-parse remark-gfm remark-math remark-wiki-link remark-obsidian-callout remark-rehype rehype-katex rehype-pretty-code shiki rehype-stringify mermaid react-force-graph-2d`
  and `npm install -D vitest @vitejs/plugin-react jsdom @testing-library/react`.
  Expected: `web/package.json` lists all runtime and dev dependencies.

- [ ] **Step 4: Configure `web/vitest.config.ts` and `"test": "vitest run"` script**
  Set `@` alias to `./src` and environment to `node` (with `jsdom` per-file override where needed).

- [ ] **Step 5: Create `ThemeProvider` in `web/src/components/theme-provider.tsx` and wire into `web/src/app/layout.tsx`**
  Wrap `{children}` with `<ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>` and add `suppressHydrationWarning` on `<html>`.

- [ ] **Step 6: Write and run smoke test in `web/src/lib/__tests__/smoke.test.ts`**
  ```ts
  import { describe, it, expect } from 'vitest';
  describe('vitest setup', () => {
    it('runs tests in web/', () => expect(true).toBe(true));
  });
  ```
  Run: `cd web && npm test`
  Expected: PASS (1 test).

---

### Task 2: Vault Indexer, Tree Builder & Backlink/Graph Engine

**Files:**
- Create: `web/src/lib/obsidian/types.ts`
- Create: `web/src/lib/obsidian/vault.ts`
- Test: `web/src/lib/obsidian/__tests__/vault.test.ts`

**Interfaces:**
- Consumes: filesystem directory (`vaultDir: string`, defaulting to `path.resolve(process.cwd(), '../brainspace')`)
- Produces:
  - `ObsidianNote`, `TreeNode`, `BacklinkItem`, `GraphData`, `VaultIndex` in `web/src/lib/obsidian/types.ts`
  - `buildVaultIndex(vaultDir?: string): Promise<VaultIndex>`
  - `resolveWikiLink(target: string, index: VaultIndex): { note: ObsidianNote | null; heading?: string }`

- [ ] **Step 1: Write failing tests in `web/src/lib/obsidian/__tests__/vault.test.ts`**
  Cover using a temporary fixture directory (`fs.mkdtempSync`):
  - Ignores `.obsidian/`, `.trash/`, and `draft: true` notes.
  - Maps `index.md` inside a subfolder to the folder slug and builds `TreeNode[]`.
  - Resolves `[[short-name]]`, `[[folder/note]]`, `[[note|Alias]]`, `[[note#Heading]]`, and `aliases` frontmatter.
  - Handles duplicate filenames in different folders (exact path `[[b/dup]]` wins; ambiguous short `[[dup]]` resolves deterministically).
  - Handles Vietnamese/Unicode filenames with spaces (`Ghi chú.md`).
  - Computes `backlinks` map with source excerpt and `graph` (`nodes`, `links`).

- [ ] **Step 2: Run test to verify it fails**
  Run: `cd web && npx vitest run src/lib/obsidian/__tests__/vault.test.ts`
  Expected: FAIL (`Cannot find module '../vault'`).

- [ ] **Step 3: Define types in `web/src/lib/obsidian/types.ts`**
  Include `ObsidianNote` (`slug`, `filePath`, `title`, `tags`, `aliases`, `rawContent`, `excerpt`), `TreeNode` (`name`, `slug`, `type: 'file' | 'folder'`, `children?`), `BacklinkItem` (`sourceSlug`, `sourceTitle`, `excerpt`), `GraphData` (`nodes`, `links`), and `VaultIndex` (`notesBySlug`, `tree`, `backlinksBySlug`, `graph`, `assetsByName`).

- [ ] **Step 4: Implement `buildVaultIndex` and `resolveWikiLink` in `web/src/lib/obsidian/vault.ts`**
  Scan `vaultDir` recursively, parse `gray-matter`, build slug & asset maps, extract `[[...]]` links (excluding code blocks), and populate `backlinksBySlug` and `graph`.

- [ ] **Step 5: Run test to verify it passes**
  Run: `cd web && npx vitest run src/lib/obsidian/__tests__/vault.test.ts`
  Expected: PASS (all cases).

---

### Task 3: Obsidian Markdown Parser & Cycle-Safe Embed Resolver

**Files:**
- Create: `web/src/lib/obsidian/parser.ts`
- Test: `web/src/lib/obsidian/__tests__/parser.test.ts`

**Interfaces:**
- Consumes: `VaultIndex`, `resolveWikiLink` from Task 2
- Produces:
  - `ParsedNote` (`html: string`, `headings: HeadingItem[]`)
  - `parseNoteMarkdown(rawContent: string, currentSlug: string, index: VaultIndex, options?: { depth?: number; visited?: Set<string> }): Promise<ParsedNote>`

- [ ] **Step 1: Write failing tests in `web/src/lib/obsidian/__tests__/parser.test.ts`**
  Assert:
  - `[[existing-note|Display]]` renders `<a href="/notes/existing-note">Display</a>`.
  - `[[missing-note]]` renders `<a ... data-unresolved="true">missing-note</a>` (no crash).
  - `> [!warning] Title\n> Body` renders callout markup with `data-callout="warning"`.
  - Raw `{ }`, `<tag>`, and `$E = mc^2$` render safely without MDX errors.
  - `![[child-note]]` embeds child HTML; `A -> B -> A` embed cycle halts at max depth `2` with a cycle notice.
  - `![[photo.png]]` rewrites to `/api/assets/photo.png`.
  - Extracts `headings` (`id`, `text`, `level`) for Outline TOC.

- [ ] **Step 2: Run test to verify it fails**
  Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
  Expected: FAIL (`Cannot find module '../parser'`).

- [ ] **Step 3: Implement `parseNoteMarkdown` in `web/src/lib/obsidian/parser.ts`**
  Pre-process `![[...]]` embeds (distinguishing image extensions vs note embeds, enforcing `depth <= 2` and `visited` set), then run `unified` (`remark-parse` → `remark-gfm` → `remark-math` → `remark-wiki-link` → `remark-obsidian-callout` → `remark-rehype` → `rehype-katex` → `rehype-pretty-code` with dual themes → heading ID/TOC extractor → `rehype-stringify`).

- [ ] **Step 4: Run test to verify it passes**
  Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
  Expected: PASS.

---

### Task 4: Secure Vault Asset API Route

**Files:**
- Create: `web/src/app/api/assets/[...path]/route.ts`
- Test: `web/src/app/api/assets/[...path]/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `brainspace/` directory on disk
- Produces: `GET(req: Request, context: { params: Promise<{ path: string[] }> }): Promise<Response>` and pure helper `resolveSafeAssetPath(segments: string[], vaultDir?: string): string | null`

- [ ] **Step 1: Write failing tests in `web/src/app/api/assets/[...path]/__tests__/route.test.ts`**
  Assert:
  - Valid relative path inside vault returns resolved file path and `200` with matching `Content-Type`.
  - Path traversal (`['..', 'web', 'package.json']`) returns `null` / `403`.
  - Hidden/Obsidian path (`['.obsidian', 'app.json']`) returns `null` / `403`.
  - Missing file returns `404`.

- [ ] **Step 2: Run test to verify it fails**
  Run: `cd web && npx vitest run src/app/api/assets`
  Expected: FAIL (`Cannot find module '../route'`).

- [ ] **Step 3: Implement `resolveSafeAssetPath` and `GET` handler in `web/src/app/api/assets/[...path]/route.ts`**
  Verify `resolved.startsWith(vaultRoot + path.sep)` and reject any segment starting with `.`, then stream file bytes with MIME type lookup.

- [ ] **Step 4: Run test to verify it passes**
  Run: `cd web && npx vitest run src/app/api/assets`
  Expected: PASS.

---

### Task 5: Zustand Workspace Store

**Files:**
- Create: `web/src/stores/workspace-store.ts`
- Test: `web/src/stores/__tests__/workspace-store.test.ts`

**Interfaces:**
- Consumes: `zustand`, `zustand/middleware` (`persist`)
- Produces: `useWorkspaceStore` with:
  - `leftSidebarOpen: boolean`, `rightSidebarOpen: boolean`
  - `rightPanelTab: 'outline' | 'graph' | 'backlinks'`
  - `expandedFolders: string[]`
  - `commandOpen: boolean`, `globalGraphOpen: boolean`
  - `toggleLeftSidebar()`, `toggleRightSidebar()`, `setRightPanelTab(tab)`, `toggleFolder(path)`, `setCommandOpen(open)`, `setGlobalGraphOpen(open)`

- [ ] **Step 1: Write failing tests in `web/src/stores/__tests__/workspace-store.test.ts`**
  Assert:
  - Toggling sidebars, switching `rightPanelTab`, and adding/removing `expandedFolders`.
  - `partialize` includes `leftSidebarOpen`, `rightSidebarOpen`, `rightPanelTab`, `expandedFolders` and excludes `commandOpen` and `globalGraphOpen`.

- [ ] **Step 2: Run test to verify it fails**
  Run: `cd web && npx vitest run src/stores/__tests__/workspace-store.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `useWorkspaceStore` in `web/src/stores/workspace-store.ts`**
  Use `create<WorkspaceState>()(persist(..., { name: 'brainspace-workspace', partialize: ... }))`.

- [ ] **Step 4: Run test to verify it passes**
  Run: `cd web && npx vitest run src/stores/__tests__/workspace-store.test.ts`
  Expected: PASS.

---

### Task 6: Obsidian Workspace UI Components (`shadcn/ui` + Tailwind + Mobile-First)

**Files:**
- Create: `web/src/components/layout/ribbon.tsx`
- Create: `web/src/components/layout/mobile-header.tsx`
- Create: `web/src/components/layout/file-explorer.tsx`
- Create: `web/src/components/layout/right-sidebar.tsx`
- Create: `web/src/components/layout/workspace-shell.tsx`
- Create: `web/src/components/obsidian/note-reader.tsx`
- Create: `web/src/components/obsidian/mermaid-block.tsx`
- Create: `web/src/components/obsidian/graph-view.tsx`
- Create: `web/src/components/obsidian/backlinks-list.tsx`
- Create: `web/src/components/search/quick-switcher.tsx`

**Interfaces:**
- Consumes: `ObsidianNote`, `TreeNode`, `BacklinkItem`, `GraphData`, `HeadingItem` from Task 2/3; `useWorkspaceStore` from Task 5; `useTheme` from `next-themes`.
- Produces:
  - `<WorkspaceShell tree={TreeNode[]} notes={NoteSummary[]} currentNote={ObsidianNote} headings={HeadingItem[]} backlinks={BacklinkItem[]} graph={GraphData}>{children}</WorkspaceShell>`
  - `<NoteReader note={ObsidianNote} html={string} backlinks={BacklinkItem[]} />`

- [ ] **Step 1: Build `Ribbon` and `MobileHeader`**
  - `MobileHeader` (`md:hidden`): Left `Sheet` trigger (File Explorer), current note title, Search button (`setCommandOpen(true)`), Dark/Light toggle, Right `Sheet` trigger (Outline/Graph/Backlinks).
  - `Ribbon` (`hidden md:flex`): Vertical icon bar with Toggle Left Sidebar, Quick Switcher (`Ctrl/Cmd + K`), Global Graph (`setGlobalGraphOpen(true)`), Theme toggle.

- [ ] **Step 2: Build `FileExplorer` and `RightSidebar`**
  - `FileExplorer`: Filter input + recursive `Collapsible` tree reading `expandedFolders` & `toggleFolder` from `useWorkspaceStore`, highlighting active `currentSlug`.
  - `RightSidebar`: `Tabs` (`outline`, `graph`, `backlinks`) synced with `rightPanelTab` in `useWorkspaceStore`.

- [ ] **Step 3: Build `GraphView` (dynamic import `react-force-graph-2d` with `ssr: false`), `MermaidBlock`, `BacklinksList`, and `NoteReader`**
  - `GraphView` adapts node/edge colors from `useTheme()` (`resolvedTheme`) and navigates to `/notes/<slug>` on node click.
  - `NoteReader` renders title, tag `Badge`s, styled Obsidian callouts/KaTeX/Shiki HTML, hydrates `pre > code.language-mermaid` via `MermaidBlock`, and renders `BacklinksList` at the bottom.

- [ ] **Step 4: Build `QuickSwitcher` (`CommandDialog` bound to `Ctrl/Cmd + K`) and `WorkspaceShell`**
  - `WorkspaceShell` renders `MobileHeader` on `< 768px` and `Ribbon` + `ResizablePanelGroup` (`left` | `main` | `right`) on `>= 768px`, plus Global Graph `Dialog` and `QuickSwitcher`.
  - Guard `localStorage`-backed UI state with a mounted check where needed to avoid hydration mismatch.

- [ ] **Step 5: Verify TypeScript compilation**
  Run: `cd web && npx tsc --noEmit`
  Expected: Exit code `0`, no type errors.

---

### Task 7: App Routes (`/`, `/notes/[[...slug]]`) & Full Verification

**Files:**
- Modify: `web/src/app/globals.css` (add KaTeX CSS import, Shiki dual-theme CSS rules, Obsidian callout styles)
- Create: `web/src/app/page.tsx`
- Create: `web/src/app/notes/[[...slug]]/page.tsx`

**Interfaces:**
- Consumes: `buildVaultIndex` (Task 2), `parseNoteMarkdown` (Task 3), `WorkspaceShell` & `NoteReader` (Task 6)
- Produces: Working routes `/` and `/notes/[[...slug]]`

- [ ] **Step 1: Add Obsidian callout, KaTeX, and Shiki dual-theme styles to `web/src/app/globals.css`**
  Style `[data-callout="note" | "tip" | "warning" | "danger" | "info"]`, `[data-unresolved="true"]`, and `.dark` Shiki variables.

- [ ] **Step 2: Implement `web/src/app/page.tsx` and `web/src/app/notes/[[...slug]]/page.tsx`**
  - `/` renders `index.md` from `brainspace/` if present, otherwise falls back to the first note (e.g. `Untitled.md`) or a clean Vault Overview inside `WorkspaceShell`.
  - `/notes/[[...slug]]` resolves the note from `buildVaultIndex()`, calls `notFound()` if missing, parses HTML + headings via `parseNoteMarkdown()`, and renders `WorkspaceShell` + `NoteReader`.

- [ ] **Step 3: Run full test suite and production build**
  Run: `cd web && npm test && npm run build`
  Expected: All Vitest tests PASS and `next build` exits with code `0`.

- [ ] **Step 4: Verify live UI in browser (Desktop `1440px` & Mobile `375px`, Light & Dark mode)**
  Start `cd web && npm run dev`, open `http://localhost:3000`, and verify:
  - No console/hydration errors.
  - `brainspace/Untitled.md` (and test wikilink/callout rendering) displays in Obsidian layout.
  - Sidebar resize, `Ctrl/Cmd + K` Quick Switcher, Dark mode toggle, and Mobile `Sheet` drawers work cleanly.
