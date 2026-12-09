# Multi-vault Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve every direct subfolder of `knowledge/` as its own read-only Obsidian vault under `/v/<vault>/…`, with a vault picker at `/` and a vault dropdown in the workspace.

**Architecture:** A `vault-registry` lists vault folders and keeps one lazily created `VaultIndexService` per vault (existing service code reused unchanged apart from a `vault` stamp). Every URL is built by helpers in `url.ts` from the vault name carried on `VaultIndex.vault` (server) or `useVault()` (client). The Zustand store keeps flat state for the current vault and swaps per-vault snapshots on `switchVault`.

**Tech Stack:** Next.js 16.5 App Router (`cacheComponents`), React 19, TypeScript, Zustand, `@base-ui/react`, Tailwind v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-multi-vault-design.md`

## Global Constraints

- All commands run from `web/` (`npm test`, `npm run lint`, `npm run build`, `npx vitest run <file>`).
- Before touching Next.js routing/caching APIs read `web/AGENTS.md` and `web/node_modules/next/dist/docs/`; keep the `<!-- BEGIN:nextjs-agent-* -->` blocks.
- DOM tests start with `// @vitest-environment jsdom`.
- `knowledge/` is user content: do not modify it (only `knowledge/demo/` exists; tests use temp dirs). Sole exception: the throwaway `knowledge/zz-verify/` in Task 9, deleted in the same step.
- Tasks 2–6 change shared URLs: the full suite is only expected green from Task 6 on; each task runs the test paths it lists.
- Vault rule: direct subfolder of `knowledge/`, real directory (no symlink), name not starting with `.`; order `localeCompare`; re-read per call.
- URLs: `/v/<vault>`, `/v/<vault>/notes/<slug>`, `/api/v/<vault>/notes/<slug>`, `/api/v/<vault>/assets/<path>`, `/api/v/<vault>/search?q=`. Vault name is one `encodeURIComponent` segment; slugs encoded per segment.
- Unknown vault: page `notFound()`, API `404` JSON `{ "error": "Vault not found" }` with `Cache-Control: no-store`, no disk paths in bodies.
- Persist key `knowledge-workspace-v2`; old key `knowledge-workspace` is removed, not migrated.
- UI copy (Vietnamese, exact): picker empty state `Chưa có vault nào trong knowledge/`; dropdown last item `Tất cả vault…`; 404 link `Chọn vault khác`.
- The repo is not a git repository: "Commit" steps are skipped unless `git rev-parse` succeeds in the repo root.

## Review Focus

1. Vault names with spaces / Vietnamese (NFD on disk, NFC in URL) — page, API and asset URLs must resolve; pinned in Task 3 (`resolveVaultDir` NFD test) and Task 1 (encoding test).
2. A vault-name URL segment that is `..`, `%2E%2E`, `a%2Fb` or a dot-folder name (`.obsidian`) — must 404, never read outside `knowledge/`; pinned in Task 3 and Task 4.
3. Two vaults with a note at the same slug — rendered HTML, preview cache and search must not leak across; pinned in Task 2 (render-cache) and Task 6 (preview cache key).
4. Switching vault while tabs are open — the old vault's tabs must never render under the new vault URL, and returning restores them; pinned in Task 7.
5. A vault folder deleted while the server runs — next request 404 and its watcher closed; pinned in Task 3.

---

### Task 1: URL helpers

**Files:**
- Modify: `web/src/lib/obsidian/url.ts`
- Test: `web/tests/lib/obsidian/url.test.ts` (create)

**Interfaces:**
- Produces:
  - `vaultHref(vault: string): string`
  - `noteHref(vault: string, slug: string, hash?: string): string` (hash without `#`; appended as `#${hash}` raw, as today's callers do)
  - `assetHref(vault: string, path: string, fragment?: string): string` (fragment includes its leading `#`/`?` as the parser passes it today)
  - `apiNoteHref(vault: string, slug: string): string`
  - `searchApiHref(vault: string, query: string): string`
  - `parseNoteHref(vault: string, href: string): { slug: string; hash?: string } | null` — accepts only hrefs starting with `noteHref(vault, "")` prefix (`/v/<enc vault>/notes/`), decodes segments (bad escapes kept raw), NFC-normalises, returns null for empty slug.
  - `encodeNoteHref` is deleted.

- [ ] **Step 1: Write the failing test** — cases:
  - `noteHref("demo", "03 Resources/Ghi chú.md")` → `"/v/demo/notes/03%20Resources/Ghi%20ch%C3%BA.md"`
  - `noteHref("Dự án", "a")` → `"/v/D%E1%BB%B1%20%C3%A1n/notes/a"`; `noteHref("demo", "a", "h1")` → `"/v/demo/notes/a#h1"`
  - `noteHref("demo", "a//b/")` → `"/v/demo/notes/a/b"` (empty segments dropped)
  - `assetHref("demo", "Attachments/x y.png")` → `"/api/v/demo/assets/Attachments/x%20y.png"`
  - `apiNoteHref("demo", "a?b#c")` → `"/api/v/demo/notes/a%3Fb%23c"`
  - `searchApiHref("demo", "a b&c")` → `"/api/v/demo/search?q=a%20b%26c"`
  - `vaultHref("a/b")` → `"/v/a%2Fb"`
  - `parseNoteHref("demo", "/v/demo/notes/03%20Resources/x#h")` → `{ slug: "03 Resources/x", hash: "h" }`; `parseNoteHref("demo", "/v/other/notes/x")` → `null`; `parseNoteHref("demo", "/notes/x")` → `null`; `parseNoteHref("demo", "/v/demo/notes/")` → `null`.
- [ ] **Step 2:** `npx vitest run tests/lib/obsidian/url.test.ts` → FAIL (exports missing).
- [ ] **Step 3:** Implement the helpers in `url.ts`; `encodeSegments(path)` shared internally.
- [ ] **Step 4:** Same command → PASS. (Callers of `encodeNoteHref` still compile-fail until Task 6; do not run the full suite yet.)

### Task 2: Vault-aware index and server-rendered URLs

**Files:**
- Modify: `web/src/lib/obsidian/types.ts` (`VaultIndex`), `vault-assemble.ts`, `vault.ts`, `parser.ts` (lines ~564, 748, 977, 1006, 1009, 1030, 1090, 1435), `canvas.ts` (~162, ~174), `sanitize.ts` (~102-125), `vault-service.ts` (assemble seam only)
- Test: `tests/lib/obsidian/parser.test.ts`, `canvas.test.ts`, `sanitize.test.ts`, `render-cache.test.ts`, `vault-golden.test.ts` + `__golden__/rich-vault.json`, any test calling `assembleVaultIndex`/`buildVaultIndex`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces:
  - `VaultIndex.vault: string`
  - `assembleVaultIndex(entries: Iterable<VaultEntry>, previous: VaultIndex | null = null, vault = "")` — stamps `vault` (empty string only in pure unit tests that never render URLs).
  - `buildVaultIndex(vaultDir: string, vault: string = path.basename(vaultDir))` — `DEFAULT_VAULT_DIR` removed (no default dir).
  - `VaultIndexServiceOptions.vault: string` (required) and seam `assemble?: (entries, previous, vault: string) => VaultIndex`.
  - `isSameOriginPdfAssetSrc(src)` accepts `/api/v/<one non-dot segment>/assets/…pdf` only.

- [ ] **Step 1: Update/write failing tests**
  - parser: a wiki-link in an index built with vault `"demo"` renders `href="/v/demo/notes/…"`; an embedded image renders `src="/api/v/demo/assets/…"`; vault `"Dự án"` is percent-encoded in both.
  - canvas: file node asset and background use `/api/v/demo/assets/…`.
  - sanitize: `true` for `/api/v/demo/assets/a.pdf`, `/api/v/D%E1%BB%B1/assets/a.PDF?x`; `false` for `/api/assets/a.pdf`, `/api/v/../assets/a.pdf`, `/api/v/%2E%2E/assets/a.pdf`, `/api/v//assets/a.pdf`, `/api/v/demo/notes/a.pdf`.
  - render-cache: two indexes with vaults `"a"`, `"b"` each containing slug `x.md` with different bodies → `renderNote` returns each vault's own html with its own prefix.
  - golden: build with `buildVaultIndex(tmpDir, "golden")`.
- [ ] **Step 2:** Run those files → FAIL.
- [ ] **Step 3:** Implement: thread `index.vault` into every URL site via the Task 1 helpers; sanitize checks prefix `/api/v/`, then the vault segment with the same per-segment decoding rules as the path segments, then `/assets/`.
- [ ] **Step 4:** Regenerate the golden file with the test's existing update mechanism; `diff` old vs new must show only `/notes/`→`/v/golden/notes/` and `/api/assets/`→`/api/v/golden/assets/` changes plus the new `vault` field. Any other difference → stop and investigate.
- [ ] **Step 5:** `npx vitest run tests/lib/obsidian` → PASS.

### Task 3: Vault registry and per-vault services

**Files:**
- Create: `web/src/lib/obsidian/vault-registry.ts`
- Modify: `web/src/lib/obsidian/vault-service.ts` (replace `getVaultIndexService`/`getVaultIndex` singleton), `web/src/instrumentation.ts`
- Test: `web/tests/lib/obsidian/vault-registry.test.ts` (create), `tests/instrumentation.test.ts`, `tests/lib/obsidian/vault-service*.test.ts` (singleton tests move to registry)

**Interfaces:**
- Produces (all in `vault-registry.ts`):
  - `KNOWLEDGE_ROOT: string` (`path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../knowledge")`)
  - `interface VaultInfo { name: string }`
  - `listVaults(root = KNOWLEDGE_ROOT): Promise<VaultInfo[]>`
  - `resolveVaultDir(name: string, root = KNOWLEDGE_ROOT): Promise<string | null>` — returns `path.join(root, <on-disk entry name>)`
  - `class VaultNotFoundError extends Error`
  - `getVaultIndex(name: string, root = KNOWLEDGE_ROOT): Promise<VaultIndex>` — throws `VaultNotFoundError`
  - `closeAllVaultServices(): void` (tests/shutdown)
- Services map: `processGlobal("obsidian-vault-services", () => new Map<string, VaultIndexService>())`, keyed by `root + "\0" + onDiskName`; watch disabled when `NEXT_PHASE === "phase-production-build"` (same rule as today).

- [ ] **Step 1: Write failing tests** (temp root with `demo/`, `Dự án/` created with an NFD name, `.hidden/`, `file.md`, and a symlink `link -> <outside dir>`):
  - `listVaults` → `[{name:"demo"},{name:"Dự án"}]` (names as on disk, `localeCompare` order); missing root → `[]`.
  - `resolveVaultDir`: `"demo"` ok; NFC `"Dự án"` resolves to the NFD folder; `""`, `"."`, `".."`, `"a/b"`, `"a\\b"`, `"a\0"`, `".hidden"`, `"file.md"`, `"link"`, `"nope"` → `null`.
  - `getVaultIndex("demo")` twice → same service (spy on `createVaultIndexService` called once) and `index.vault === "demo"`; `getVaultIndex("nope")` rejects `VaultNotFoundError`.
  - after `fs.rmSync(demo)`, `getVaultIndex("demo")` rejects `VaultNotFoundError` and the old service's `close` was called.
  - instrumentation: with two vaults mocked from `listVaults`, `getVaultIndex` called once per vault; one rejecting does not stop the other; still skipped on edge and during build.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement registry; remove `__obsidianVaultIndexService`, `getVaultIndexService`, `getVaultIndex` from `vault-service.ts` (and `DEFAULT_VAULT_DIR` import); update instrumentation.
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian tests/instrumentation.test.ts` → PASS.

### Task 4: API routes under `/api/v/[vault]`

**Files:**
- Move: `src/app/api/{notes/[...slug],assets/[...path],search}/route.ts` → `src/app/api/v/[vault]/{notes/[...slug],assets/[...path],search}/route.ts`
- Move tests correspondingly: `tests/app/api/v/[vault]/…`, update `tests/app/api/rethrow-control-flow.test.ts`

**Interfaces:**
- Consumes: Task 3 `getVaultIndex`, `resolveVaultDir`, `VaultNotFoundError`.
- Produces:
  - `type VaultIndexLoader = (vault: string) => Promise<VaultIndex>` and `type VaultDirResolver = (vault: string) => Promise<string | null>`
  - `createNoteGetHandler(load?: VaultIndexLoader)`, `createSearchGetHandler(load?: VaultIndexLoader)`, `createAssetGetHandler(load?: VaultIndexLoader, resolveDir?: VaultDirResolver)` — defaults are the registry functions. Route params become `{ vault: string; slug?: string[] }` etc.
  - `resolveSafeAssetPath(segments, vaultDir: string)` — `vaultDir` now required (both `../knowledge` fallbacks removed).
- Handlers decode `vault` with `decodeURIComponent` (bad escape → 404) and NFC; `VaultNotFoundError` → 404 `{ error: "Vault not found" }`.

- [ ] **Step 1: Update/write failing tests** — tests build loaders over a temp root with `listVaults`/`resolveVaultDir`/`getVaultIndex(name, tmpRoot)`:
  - notes: `GET` with `{vault:"demo", slug:[…]}` returns the note with `html` containing `/v/demo/notes/`; `{vault:"nope"}` → 404 `Vault not found`; `{vault:"%2E%2E"}` → 404.
  - search: results only from the requested vault (same word in vaults `a` and `b`, query on `a` returns only `a`'s slugs).
  - assets: image embedded by vault `a` → 200 via `{vault:"a"}`, 404 via `{vault:"b"}` even if `b` contains no such file; unknown vault → 404 with no path in body.
  - rethrow test still passes Next control-flow errors through for each handler.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Move/implement. **Step 4:** `npx vitest run tests/app/api` → PASS.

### Task 5: Pages — vault picker, `/v/[vault]` workspace, VaultContext

**Files:**
- Create: `src/app/page.tsx` (picker; replaces `(workspace)/page.tsx`), `src/app/v/[vault]/layout.tsx`, `src/app/v/[vault]/page.tsx`, `src/app/v/[vault]/notes/[[...slug]]/page.tsx`, `src/app/v/[vault]/not-found.tsx`, `src/components/obsidian/vault-context.tsx`
- Delete: `src/app/(workspace)/`
- Modify: `src/components/obsidian/vault-page.tsx`, `src/components/layout/workspace-shell.tsx` (props)
- Test: move `tests/app/(workspace)/notes/page.test.ts` → `tests/app/v/[vault]/notes/page.test.ts`; create `tests/app/vault-picker.test.tsx`; update `tests/components/obsidian/vault-page-dto.test.tsx`

**Interfaces:**
- Consumes: Task 3 registry.
- Produces:
  - `vault-context.tsx` (client): `VaultProvider({ vault, vaults, children })`, `useVault(): string` (throws outside provider), `useVaults(): VaultInfo[]`.
  - `getCachedVaultIndex(vault: string)` (React `cache`, still `await connection()` first; `VaultNotFoundError` → `notFound()`).
  - `VaultNotePage({ vault, noteSlug })`.
  - `WorkspaceShellProps` gains `vault: string; vaults: VaultInfo[]`; the shell renders inside `VaultProvider`.
  - Layout params `{ vault: string }` decoded + NFC; `generateStaticParams` per spec §3 (layout: `{vault}` per vault; notes: `{vault, slug}` per note/canvas plus `{vault, slug: []}`).
  - Metadata title `${note.title} — ${vault}`; picker title `Knowledge`.
- Picker: server component, `await connection()`, `listVaults()`, renders `<a href={vaultHref(name)}>` cards with the name; empty → `Chưa có vault nào trong knowledge/`.
- `not-found.tsx` under `v/[vault]` shows a message and a link `Chọn vault khác` to `/`.

- [ ] **Step 1: Failing tests** — picker renders one link per vault with `href="/v/demo"` and the empty text when none; notes page `generateStaticParams` returns entries for two temp vaults; `generateMetadata` title contains the vault; unknown vault calls `notFound` (mock `next/navigation`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (read Next docs on `not-found`, `generateStaticParams` for nested dynamic segments under `cacheComponents` first). **Step 4:** `npx vitest run tests/app tests/components/obsidian/vault-page-dto.test.tsx` → PASS.

### Task 6: Client components use the vault

**Files:**
- Modify: `note-reader.tsx`, `hover-preview.tsx`, `canvas-viewer.tsx`, `note-properties.tsx`, `graph-view.tsx`, `graph-node-preview.tsx`, `note-breadcrumb.tsx`, `backlinks-list.tsx`, `outgoing-links-list.tsx` (in `components/obsidian/`); `right-sidebar.tsx`, `bookmarks-panel.tsx`, `tab-bar.tsx`, `file-explorer.tsx`, `status-bar.tsx` (in `components/layout/`); `search-panel.tsx`, `quick-switcher.tsx`; `src/lib/obsidian/note-preview-cache.ts`
- Test: the matching existing tests under `tests/components/**` and `tests/lib/obsidian/note-preview-cache.test.ts`; render them inside `VaultProvider vault="demo"`.

**Interfaces:**
- Consumes: Task 1 helpers, Task 5 `useVault()`.
- Produces: `fetchNotePreview(vault: string, slug: string, signal?: AbortSignal)`; cache key `` `${vault}\0${slug}` ``.
- Rules: every `encodeNoteHref(x)` → `noteHref(vault, x)`; `router.push("/")` in tab-bar → `router.push(vaultHref(vault))`; `a[href^="/notes/"]` selectors and the two local `decodeInternalHrefSlug` copies → `parseNoteHref(vault, href)` with selector `` `a[href^="${noteHref(vault, "")}"]` `` (CSS-escape the value); search fetch → `searchApiHref(vault, q)`; status bar shows the vault name.

- [ ] **Step 1:** Update tests to the new URLs and add: preview cache — same slug in vaults `a`/`b` triggers two fetches to `/api/v/a/notes/x` and `/api/v/b/notes/x`; hover-preview ignores `/v/other/notes/x` links.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npx vitest run tests/components tests/lib` → PASS; `npx tsc --noEmit` shows no `encodeNoteHref` or `/notes/` literal left (`grep -rn '"/notes/\|`/notes/\|/api/assets\|/api/notes\|/api/search' src` returns nothing).

### Task 7: Per-vault workspace state

**Files:**
- Modify: `src/stores/workspace-store.ts`
- Create: `src/components/obsidian/vault-sync.tsx`
- Modify: `src/app/v/[vault]/layout.tsx` (wrap children), `src/app/page.tsx` (prune call via a small client component)
- Test: `tests/stores/workspace-store.test.ts`, create `tests/components/obsidian/vault-sync.test.tsx`

**Interfaces:**
- Produces:
  - `type VaultWorkspace = Pick<WorkspaceState, "openTabs" | "historyStack" | "historyIndex" | "expandedFolders" | "bookmarkedSlugs" | "isEmptyWorkspace" | "globalGraphSettings" | "localGraphSettings">`
  - state `currentVault: string | null`, `vaultSnapshots: Record<string, VaultWorkspace>`; actions `switchVault(name: string): void`, `pruneVaultSnapshots(names: string[]): void`
  - persist name `knowledge-workspace-v2`, `WORKSPACE_STORAGE_VERSION = 2`; on rehydrate `localStorage.removeItem("knowledge-workspace")`; each snapshot normalised with the existing per-field normalisers on load.
  - `VaultSync({ vault, children })`: calls `switchVault(vault)` in an effect after store hydration; renders `null` until `currentVault === vault`.

- [ ] **Step 1: Failing tests**
  - open tabs `a.md` in vault `x`, `switchVault("y")` → `openTabs` empty, `isEmptyWorkspace` default; `switchVault("x")` → `a.md` tab back; bookmarks and `globalGraphSettings` likewise per vault.
  - `readableLineLength`, `leftSidebarOpen`, `rightPanelTab` unchanged across switches.
  - `switchVault` to current vault is a no-op (state object identity kept).
  - `activeNoteContext` reset, `commandOpen` false after a switch.
  - persisted payload under `knowledge-workspace-v2` includes `vaultSnapshots`; a pre-existing `knowledge-workspace` item is removed after hydration; a snapshot with `openTabs: "garbage"` loads as defaults.
  - `pruneVaultSnapshots(["x"])` drops `y`.
  - VaultSync (jsdom): with store on vault `x` holding tabs, rendering `<VaultSync vault="y"><TabBar/></VaultSync>` never renders `x`'s tab titles.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npx vitest run tests/stores tests/components` → PASS.

### Task 8: Dropdown primitive and vault switcher

**Files:**
- Create: `src/components/ui/dropdown-menu.tsx`, `src/components/layout/vault-switcher.tsx`
- Modify: `src/components/layout/left-sidebar.tsx` (switcher pinned at bottom), `src/components/layout/mobile-header.tsx`
- Test: create `tests/components/layout/vault-switcher.test.tsx`; update `workspace-shell-mobile.test.tsx`

**Interfaces:**
- Consumes: `useVault()`, `useVaults()`, `vaultHref`.
- Produces: `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuSeparator` wrapping `@base-ui/react/menu` (follow the shadcn base-ui variant and the styling of `components/ui/*`); `VaultSwitcher({ className? })`.
- Behaviour: trigger shows current vault name + `ChevronsUpDown` icon; items = vaults (`Check` icon on current); separator; item `Tất cả vault…` → `/`. Selecting another vault → `router.push(vaultHref(name))`; selecting the current one does nothing.

- [ ] **Step 1: Failing tests** (jsdom, mock `next/navigation`): trigger text `demo`; open menu lists `demo`, `Dự án`, `Tất cả vault…`; clicking `Dự án` pushes `/v/D%E1%BB%B1%20%C3%A1n`; clicking `demo` pushes nothing; `Tất cả vault…` pushes `/`; mobile header contains the switcher.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `npx vitest run tests/components/layout` → PASS.

### Task 9: Full verification and docs

**Files:**
- Modify: `AGENTS.md` (repo root: layout says `knowledge/` holds vault folders; `vault-registry.ts`; new routes), `web/src/lib/obsidian/vault.ts` comment references

- [ ] **Step 1:** `npm test` → all pass. `npm run lint` → 0 errors. `npm run build` → success, build output lists `/v/[vault]` routes and no `/notes` route.
- [ ] **Step 2:** Start `npm run dev` as a preview with `timeout 4h` (stop it at the end of this step). Check with `curl`: `/` contains `href="/v/demo"`; `/v/demo` 200; a known note from `knowledge/demo` 200 and its HTML links start `/v/demo/notes/`; an image asset 200; `/api/v/demo/search?q=PARA` returns results; `/v/nope` 404; `/api/v/nope/search?q=a` 404; `/api/v/%2E%2E/assets/x` 404. For switching, temporarily create `knowledge/zz-verify/Test.md` (a throwaway folder, the only allowed write to `knowledge/`), confirm `/` lists both vaults, the dropdown navigates `/v/demo` ↔ `/v/zz-verify`, and each vault restores its own tabs; then delete `knowledge/zz-verify/` and confirm `/v/zz-verify` is 404 on the next request. Stop the dev server.
- [ ] **Step 3:** Update `AGENTS.md`.
