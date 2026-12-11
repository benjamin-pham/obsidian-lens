# Path Context Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Right-click on a file/folder in the explorer, a tab, a wiki-link in a note, or a Graph node opens a menu with Copy path / Copy URL / Copy wiki-link.

**Architecture:** Pure helpers build the three strings from a `TreeNode`-derived index. One Zustand store holds the open request and the tree index; one base-ui `Menu` anchored at the cursor is mounted once in the workspace shell. Each surface calls `openPathMenu(event, request)`; the store resolves the request against the index and only then suppresses the native menu.

**Tech Stack:** Next.js 16.5, React 19, TypeScript, Zustand 5, `@base-ui/react` 1.9 `Menu`, Tailwind v4, Vitest 4 (+ jsdom, Testing Library).

**Spec:** `docs/superpowers/specs/2026-12-11-path-context-menu-design.md`

## Global Constraints

- Run every command from `web/`. Component tests start with `// @vitest-environment jsdom`.
- UI uses `@base-ui/react` (not Radix) and Tailwind v4; no new dependency (no toast library).
- Left click, middle click, drag, zoom and hover behaviour on every surface stay unchanged.
- Menu items and labels exactly: `Copy path`, `Copy URL`, `Copy wiki-link`. Folder: `Copy path` only.
- Toast copy exactly: `Copied path`, `Copied URL`, `Copied wiki-link`, `Copy failed`; visible 1.5 s; `role="status"` `aria-live="polite"`.
- Copy URL = `location.origin + noteHref(vault, slug)`.
- Wiki-link: note → `[[<basename without .md>]]`, or `[[<path without .md>]]` when that basename occurs on more than one note; canvas → `[[<basename>.canvas]]`, or `[[<path>]]` when not unique.
- The repo is not a git repository: "Checkpoint" steps mean run the listed tests; commit only if git has been initialised.

## Review Focus

- A tab or link whose slug has no file node (subfolder `index.md`, collapsed into its folder) → no custom menu and the native menu is **not** suppressed (Task 3 test `does not preventDefault for unknown slug`).
- Vietnamese / spaced paths (`01 Dự án/Kế hoạch Q4.md`) → Copy path is the raw NFC path, Copy URL is segment-encoded (Task 2 test `encodes non-ASCII and spaces in URL only`).
- Clipboard API missing or rejecting (http, permission denied) → execCommand fallback; if that also fails, toast `Copy failed` (Task 2 `copyText` tests, Task 3 `shows Copy failed`).
- Graph tag node (`kind: "tag"`) or empty canvas space → no menu, native menu not suppressed (Task 6 tests).
- Right-click on an explorer file row must not navigate (Link) or toggle a folder (Task 4 test `right-click does not toggle folder`).

---

### Task 1: `TreeNode.path`

**Files:**
- Modify: `web/src/lib/obsidian/types.ts:96-102` (TreeNode)
- Modify: `web/src/lib/obsidian/vault-assemble.ts:66-122` (folder, note, canvas nodes)
- Modify: `web/tests/lib/obsidian/__golden__/rich-vault.json` (regenerated)
- Test: `web/tests/lib/obsidian/vault-assemble.test.ts`

**Interfaces:**
- Produces: `TreeNode.path: string` — files: `normalizeUnicode(filePath)` (with extension); folders: the folder path (`currentPath`). Used by both this plan and the chat-mentions plan.

- [ ] **Step 1: Write failing tests** in `vault-assemble.test.ts`:
  - `tree nodes carry vault-relative path`: note `01 Projects/Plan.md` → file node `path === "01 Projects/Plan.md"`, its folder node `path === "01 Projects"`; canvas `Home.canvas` → `path === "Home.canvas"`.
  - `subfolder index note has no file node and folder keeps its path`: `Area/index.md` → folder `Area` with `path === "Area"` and no child file node.
- [ ] **Step 2: Run** `npx vitest run tests/lib/obsidian/vault-assemble.test.ts` — Expected: FAIL (`path` undefined).
- [ ] **Step 3: Implement** — add `path: string` to `TreeNode`; set it in the three node literals in `vault-assemble.ts`. Fix any other `TreeNode` literal the type checker flags (tests/fixtures).
- [ ] **Step 4: Regenerate golden** `UPDATE_GOLDEN=1 npx vitest run tests/lib/obsidian/vault-golden.test.ts`, then inspect the diff: only `path` fields added.
- [ ] **Step 5: Run** `npx vitest run tests/lib/obsidian && npx tsc --noEmit -p .` — Expected: PASS, no type errors.
- [ ] **Step 6: Checkpoint.**

### Task 2: Pure helpers — path strings and clipboard

**Files:**
- Create: `web/src/lib/obsidian/path-menu.ts`
- Create: `web/src/lib/clipboard.ts`
- Test: `web/tests/lib/obsidian/path-menu.test.ts`, `web/tests/lib/clipboard.test.ts` (jsdom)

**Interfaces:**
- Consumes: `TreeNode.path` (Task 1), `noteHref` from `lib/obsidian/url.ts`.
- Produces:
  ```ts
  export type PathMenuTarget =
    | { kind: "file"; path: string; slug: string; title: string; fileKind: "note" | "canvas" }
    | { kind: "folder"; path: string };
  export interface TreeFileIndex { bySlug: Map<string, PathMenuTarget & { kind: "file" }>; basenameCounts: Map<string, number> }
  export function indexTreeFiles(tree: TreeNode[]): TreeFileIndex;
  export function targetFromNode(node: TreeNode): PathMenuTarget;
  export function buildCopyPath(t: PathMenuTarget): string;
  export function buildCopyUrl(origin: string, vault: string, t: PathMenuTarget & { kind: "file" }): string;
  export function buildWikiLink(t: PathMenuTarget & { kind: "file" }, basenameCounts: Map<string, number>): string;
  // lib/clipboard.ts
  export async function copyText(text: string): Promise<boolean>;
  ```
  `basenameCounts` keys are `"<fileKind>:<lowercased basename without extension>"`.

- [ ] **Step 1: Write failing tests** (`path-menu.test.ts`):
  - `buildCopyPath` file → `"01 Projects/Plan.md"`, folder → `"01 Projects"`.
  - `buildCopyUrl("https://h", "demo", planTarget)` → `"https://h/v/demo/notes/01%20Projects/Plan"`.
  - `encodes non-ASCII and spaces in URL only`: target path `01 Dự án/Kế hoạch Q4.md` → copy path unchanged; URL equals `"https://h" + noteHref("demo", slug)`.
  - `buildWikiLink` unique note → `"[[Plan]]"`; duplicate basename (`A/Plan.md`, `B/Plan.md`) → `"[[A/Plan]]"`; canvas unique → `"[[Home.canvas]]"`; canvas duplicate → `"[[X/Home.canvas]]"`; a note and a canvas sharing a basename are both unique.
  - `indexTreeFiles` maps slugs of nested file nodes; folders are not in `bySlug`; `targetFromNode` on a folder → `{ kind: "folder", path }`, on a node without `kind` → `fileKind: "note"`.
- [ ] **Step 2: Write failing tests** (`clipboard.test.ts`, jsdom): clipboard API resolves → `true` and `execCommand` not called; `writeText` rejects → falls back to `document.execCommand("copy")` returning `true` → `true`, temporary textarea removed; no `navigator.clipboard` and `execCommand` returns `false` → `false`.
- [ ] **Step 3: Run** `npx vitest run tests/lib/obsidian/path-menu.test.ts tests/lib/clipboard.test.ts` — Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** both modules to the signatures above.
- [ ] **Step 5: Run** the same command — Expected: PASS.
- [ ] **Step 6: Checkpoint.**

### Task 3: Store, menu, toast, mounted in the shell

**Files:**
- Create: `web/src/stores/path-menu-store.ts`
- Create: `web/src/components/layout/path-context-menu.tsx`
- Create: `web/src/components/ui/copied-toast.tsx`
- Modify: `web/src/components/layout/workspace-shell.tsx` (mount `<PathContextMenu tree={tree} />` next to `<QuickSwitcher />`)
- Test: `web/tests/stores/path-menu-store.test.ts`, `web/tests/components/layout/path-context-menu.test.tsx`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces:
  ```ts
  export type PathMenuRequest = { kind: "node"; node: TreeNode } | { kind: "slug"; slug: string };
  interface PathMenuState {
    index: TreeFileIndex;
    open: boolean; x: number; y: number; target: PathMenuTarget | null;
    setTree(tree: TreeNode[]): void;
    /** Resolves; on success calls e.preventDefault() and opens; returns whether it opened. */
    openPathMenu(e: { preventDefault(): void; clientX: number; clientY: number }, req: PathMenuRequest): boolean;
    close(): void;
  }
  export const usePathMenuStore; // zustand create<PathMenuState>
  export function PathContextMenu({ tree }: { tree: TreeNode[] }): JSX.Element; // calls setTree in an effect
  export function CopiedToast(props: { message: string | null; onDone(): void }): JSX.Element | null;
  ```

- [ ] **Step 1: Write failing store tests**: `opens for a folder node with path target`; `resolves slug via index`; `does not preventDefault for unknown slug` (returns `false`, `preventDefault` spy not called, `open` stays false); `close resets open`.
- [ ] **Step 2: Write failing component tests** (render `PathContextMenu` inside `VaultProvider` for vault `demo`, open via the store):
  - file target → menu items `Copy path`, `Copy URL`, `Copy wiki-link`; folder target → only `Copy path`.
  - clicking `Copy URL` calls mocked `copyText` with `location.origin + "/v/demo/notes/…"`, closes the menu, shows status `Copied URL`.
  - `shows Copy failed` when `copyText` resolves `false`.
  - toast disappears after 1.5 s (fake timers).
- [ ] **Step 3: Run** `npx vitest run tests/stores/path-menu-store.test.ts tests/components/layout/path-context-menu.test.tsx` — Expected: FAIL.
- [ ] **Step 4: Implement.** Menu: `Menu.Root open={open} onOpenChange={(o) => !o && close()}` with `Menu.Portal > Menu.Positioner anchor={virtualEl} side="bottom" align="start" sideOffset={2}`, where `virtualEl = { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }`; reuse the popup/item classes of `components/ui/dropdown-menu.tsx`. Close also on window `scroll` (capture) while open. Mount in `workspace-shell.tsx`.
- [ ] **Step 5: Run** the same tests plus `npx vitest run tests/components/layout` — Expected: PASS (shell tests unaffected).
- [ ] **Step 6: Checkpoint.**

### Task 4: File explorer and tab bar

**Files:**
- Modify: `web/src/components/layout/file-explorer.tsx` (`TreeItem` file `<Link>` and folder trigger `<button>`)
- Modify: `web/src/components/layout/tab-bar.tsx` (tab container `div` around line 215)
- Test: `web/tests/components/layout/file-explorer.test.tsx`, `web/tests/components/layout/tab-bar.test.tsx`

**Interfaces:**
- Consumes: `usePathMenuStore.getState().openPathMenu` (Task 3).

- [ ] **Step 1: Write failing tests:**
  - explorer: `fireEvent.contextMenu` on a file row → store `target` is that file (`path` from the node); on a folder row → folder target; `right-click does not toggle folder` (folder stays collapsed, router `push` not called).
  - tab bar: contextMenu on a note tab → store target slug equals the tab slug (store seeded with `setTree`); on a tab whose slug is unknown → `open === false`.
- [ ] **Step 2: Run** `npx vitest run tests/components/layout/file-explorer.test.tsx tests/components/layout/tab-bar.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** `onContextMenu={(e) => openPathMenu(e, { kind: "node", node })}` on explorer rows and `onContextMenu={(e) => openPathMenu(e, { kind: "slug", slug: tab.slug })}` on the tab container.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 5: Wiki-links in rendered notes

**Files:**
- Modify: `web/src/components/obsidian/note-prose.tsx` (next to `handleProseClick`, ~line 172; add `onContextMenu` on the prose `div`)
- Test: `web/tests/components/obsidian/note-prose.test.tsx`

**Interfaces:**
- Consumes: `noteLinkSelector`, `parseNoteHref` (`lib/obsidian/url.ts`), `openPathMenu` (Task 3).

- [ ] **Step 1: Write failing tests:** contextMenu on `<a href="/v/demo/notes/Plan">` inside prose → store target slug `Plan`; on an anchor with `data-unresolved="true"` → store not opened and event not default-prevented; on an external `https://` link → not opened.
- [ ] **Step 2: Run** `npx vitest run tests/components/obsidian/note-prose.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** `handleProseContextMenu`: same anchor lookup as the click handler (`closest(noteLinkSelector(vault))`, skip `data-unresolved="true"`, `parseNoteHref`), then `openPathMenu(e, { kind: "slug", slug })`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 6: Graph nodes

**Files:**
- Modify: `web/src/components/obsidian/graph-engine.ts` (`GraphEngineCallbacks` line 53; `setupPointerEvents` ~line 329; bound-listener fields ~line 222; `destroy` ~line 1056)
- Modify: `web/src/components/obsidian/graph-view.tsx` (callbacks object ~line 224)
- Test: `web/tests/components/obsidian/graph-engine.test.ts`, `web/tests/components/obsidian/graph-view.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  // GraphEngineCallbacks
  onContextMenuNode?: (node: PreparedGraphNode, clientX: number, clientY: number) => void;
  // GraphEngine (public, used by the canvas listener and tests)
  handleContextMenu(e: MouseEvent, rect: { left: number; top: number }): void;
  ```

- [ ] **Step 1: Write failing engine tests** (construct `GraphEngine` without `init()`, stub the private `hitTest` via `vi.spyOn(engine as any, "hitTest")`):
  - hit note node → `onContextMenuNode(node, clientX, clientY)` called and `e.defaultPrevented === true`.
  - miss → callback not called, `defaultPrevented === false`.
  - hit tag node (`kind: "tag"`) → callback not called, not prevented.
- [ ] **Step 2: Write failing graph-view test** (existing engine mock captures callbacks): calling `capturedCallbacks.onContextMenuNode(noteNode, 10, 20)` opens the path store with `{ kind: "slug", slug: noteNode.slug }` at (10, 20).
- [ ] **Step 3: Run** `npx vitest run tests/components/obsidian/graph-engine.test.ts tests/components/obsidian/graph-view.test.tsx` — Expected: FAIL.
- [ ] **Step 4: Implement** `handleContextMenu` (hit test at `clientX - rect.left`, `clientY - rect.top`; tag nodes ignored); register a `contextmenu` canvas listener in `setupPointerEvents` stored as `onContextMenuBound` and removed in `destroy()`. In `graph-view.tsx` pass `onContextMenuNode: (node, x, y) => openPathMenu({ preventDefault() {}, clientX: x, clientY: y }, { kind: "slug", slug: node.slug })`.
- [ ] **Step 5: Run** the same command plus `npx vitest run tests/components/obsidian` — Expected: PASS.
- [ ] **Step 6: Checkpoint.**

### Task 7: Whole-feature verification

- [ ] **Step 1:** `npm run lint` — Expected: no errors.
- [ ] **Step 2:** `npm test` — Expected: all pass.
- [ ] **Step 3:** `npm run build` — Expected: success.
- [ ] **Step 4: Manual** in `npm run dev` (preview, stop after): right-click a file, a folder, a tab, a wiki-link and a graph node; paste each copied string and compare with the spec table; confirm left/middle click, drag and zoom unchanged.
- [ ] **Step 5: Checkpoint.**
