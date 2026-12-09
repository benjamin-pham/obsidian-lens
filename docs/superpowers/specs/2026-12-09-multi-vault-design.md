# Multi-vault — Design

Date: 2026-12-09
Status: Approved in brainstorming, awaiting written-spec review

## 1. Goal

`knowledge/` no longer is one Obsidian vault: each direct subfolder is its own
Obsidian project (vault). The read-only web viewer lets the reader pick a vault
from a dropdown and browse it exactly as today (notes, Canvas, Graph, search,
backlinks, assets). The viewer never creates, renames or deletes vaults.

### Decisions (from the user)

- **Vault discovery:** every *direct* subfolder of `knowledge/` whose name does
  not start with `.` is a vault. No `.obsidian/` requirement, no config file.
  The existing content has already been moved to `knowledge/demo/`.
- **URL:** path prefix — `/v/<vault>/notes/<slug>`, APIs under `/api/v/<vault>/…`.
- **`/` (bare domain):** shows a vault picker page (list only; no create).
- **Client state:** tabs, history, bookmarks, expanded folders and graph
  settings are kept **per vault**; pure UI preferences are shared.
- **Server architecture:** one `VaultIndexService` per vault (registry), lazy.

### Assumptions (not explicitly stated, chosen by default)

- Old persisted state (`knowledge-workspace` localStorage key) is discarded.
- Old routes `/notes/*`, `/api/{notes,assets,search}` are removed with no redirect.
- Vault names are shown as-is (folder name); vault order is `localeCompare`.

### Success criteria

1. `/` lists every vault in `knowledge/`; adding a folder makes it appear on the
   next request without restart.
2. `/v/demo` and `/v/demo/notes/<slug>` behave as `/` and `/notes/<slug>` did
   before (reader, Canvas, Graph, search, hover preview, assets, backlinks).
3. A dropdown in the workspace switches vault; each vault restores its own tabs,
   bookmarks and graph settings.
4. Nothing from vault A (notes, assets, search results, links) is reachable
   through vault B's URLs.
5. `npm test`, `npm run lint`, `npm run build` pass.

## 2. Routing and URLs

### Route layout

```
src/app/
  page.tsx                          "/" vault picker
  v/[vault]/
    layout.tsx                      WorkspaceShell for the vault; notFound() if unknown
    page.tsx                        /v/<vault>  (empty tab / home note, as old "/")
    notes/[[...slug]]/page.tsx      /v/<vault>/notes/<slug>
  api/v/[vault]/
    notes/[...slug]/route.ts
    assets/[...path]/route.ts
    search/route.ts
```

Removed: the `(workspace)` route group (its layout/page/notes page move under
`v/[vault]/`), and `api/notes`, `api/assets`, `api/search`.

### Central URL helpers — `src/lib/obsidian/url.ts`

```ts
vaultHref(vault)              // /v/<vault>
noteHref(vault, slug)         // /v/<vault>/notes/<encoded slug>
assetHref(vault, path)        // /api/v/<vault>/assets/<encoded path>
apiNoteHref(vault, slug)      // /api/v/<vault>/notes/<encoded slug>
searchApiHref(vault, query)   // /api/v/<vault>/search?q=<encoded>
```

The vault name is `encodeURIComponent`-encoded as one segment; slugs/paths are
encoded per segment (current `encodeNoteHref` behaviour). `encodeNoteHref` is
replaced by `noteHref`. No other module concatenates `/notes/` or `/api/` strings.

### Server-rendered HTML

- `VaultIndex` gains `vault: string` (the vault name).
- `parser.ts` (currently 7 hard-coded sites) and `canvas.ts` (2 sites) build
  `href`/`src` through the helpers using `index.vault`.
- `sanitize.ts`: the PDF-iframe allowlist matches `^/api/v/[^/]+/assets/`
  (case rules unchanged) instead of `/api/assets/`.
- `render-cache.ts`: already isolated — its `WeakMap` is keyed by `VaultIndex`
  identity, and each vault has its own index objects. No change; a test pins it.

### Client components

`v/[vault]/layout.tsx` provides `VaultContext` (`useVault()` hook). Every client
component that links or fetches (file explorer, tab bar, breadcrumb, backlinks,
outgoing links, properties, tag pane, search panel, quick switcher, bookmarks,
graph view, hover preview, canvas viewer, note reader, note-preview-cache) gets
the vault from the context and uses the helpers.

## 3. Server: vault registry and API

### `src/lib/obsidian/vault-registry.ts` (new)

```ts
export const KNOWLEDGE_ROOT: string            // path.resolve(cwd, "../knowledge"), turbopackIgnore
export interface VaultInfo { name: string }
export function listVaults(root?): Promise<VaultInfo[]>
export function resolveVaultDir(name: string, root?): Promise<string | null>
export function getVaultIndexService(name: string): Promise<VaultIndexService | null>
export function getVaultIndex(name: string): Promise<VaultIndex>   // throws VaultNotFoundError
export class VaultNotFoundError extends Error
```

`DEFAULT_VAULT_DIR` in `vault.ts` is removed; `buildVaultIndex(vaultDir)` keeps
its explicit-directory signature (used by tests).

**Discovery rule.** `readdir(KNOWLEDGE_ROOT, { withFileTypes: true })`; keep
entries that are real directories (`isDirectory()`, symlinks excluded) and whose
name does not start with `.`. Sort with `localeCompare`. A missing root yields
`[]`. The list is read on every call (one `readdir`), so new vault folders appear
without restart; no watcher on the root.

**Name validation (`resolveVaultDir`).** Return `null` when the name is empty,
`.`/`..`, contains `/`, `\` or NUL, or does not match (after NFC normalisation
of both sides) an entry returned by the discovery rule. The returned path is
built from the *on-disk* entry name, never from the URL value.

**Per-vault services.** The `globalThis.__obsidianVaultIndexService` singleton
in `vault-service.ts` is replaced by a `Map<string, VaultIndexService>` stored
via `processGlobal`. A service is created lazily on first access with
`createVaultIndexService({ root, vault })` (watcher as today). When
`resolveVaultDir` returns `null` for a name that has a service, the service is
`close()`d and removed. `createVaultIndexService` is otherwise unchanged; the new
`vault` option is stamped on every published `VaultIndex`.

`instrumentation.ts` currently warms the single index in the background; it
instead calls `listVaults()` and warms every vault in the background (errors
logged per vault, never blocking startup; still skipped during `next build`).

### API handlers

`/api/v/[vault]/notes|assets|search` resolve the index with `getVaultIndex(vault)`;
`VaultNotFoundError` → `404` JSON `{ error: "Vault not found" }` with no disk
path in the body. Existing factories that take `vaultDir` for tests take a
resolver `(vault: string) => Promise<VaultIndex>` (or root dir) instead, so tests
keep using fixture folders. The assets route drops its two hard-coded
`../knowledge` resolutions and serves only files in that vault's
`publishedAssets`, so vault isolation follows from per-vault indexes.

### Pages

- `v/[vault]/layout.tsx`: `notFound()` if `resolveVaultDir` is `null`; otherwise
  loads index + `listVaults()` and renders `WorkspaceShell` with a new `vaults`
  prop and `vault` prop, inside `VaultProvider`.
- `generateStaticParams`: layout → `[{ vault }]` for every vault; notes page →
  `{ vault, slug }` for every note/canvas of every vault plus `{ vault, slug: [] }`.
- `getCachedVaultIndex` (React `cache`) takes the vault name.
- `generateMetadata`: title `<Note> — <Vault>`.

### Vault picker — `src/app/page.tsx`

Server component: `listVaults()` → list of cards (vault name, link to
`vaultHref`). Empty list → "Chưa có vault nào trong `knowledge/`". No create
action. Styling follows existing Tailwind/shadcn patterns.

## 4. Client: state and vault switcher

### Store — `src/stores/workspace-store.ts`

Flat state and existing selectors stay. New:

```ts
currentVault: string | null
vaultSnapshots: Record<string, VaultWorkspace>
switchVault(name: string): void

type VaultWorkspace = {
  openTabs, historyStack, historyIndex, expandedFolders, bookmarkedSlugs,
  isEmptyWorkspace, globalGraphSettings, localGraphSettings
}
```

`switchVault(name)`: if `name === currentVault` no-op; otherwise save the current
per-vault fields into `vaultSnapshots[currentVault]` (when not null), load
`vaultSnapshots[name]` through the existing per-field normalisers (or defaults),
set `currentVault = name`, reset `activeNoteContext`, close command/search.

Shared (not per vault): `leftSidebarOpen`, `rightSidebarOpen`, `leftPanelTab`,
`rightPanelTab`, `readableLineLength`, `propertiesCollapsed`.

Persist: storage key `knowledge-workspace-v2` storing shared fields,
`currentVault`, the current per-vault fields and `vaultSnapshots`. On load the
old `knowledge-workspace` key is removed. `pruneVaultSnapshots(names)` drops
snapshots of vaults that no longer exist; called from the vault picker and the
vault layout (client side, with the server-provided vault list).

### URL → store sync

`<VaultSync vault>` (client) wraps the workspace children: on mount/change it
calls `switchVault(vault)` and renders children only once
`currentVault === vault` (after hydration), so tabs of the previous vault never
flash. The URL is the source of truth.

### Vault switcher

- New primitive `src/components/ui/dropdown-menu.tsx` (shadcn pattern on
  `@base-ui/react` Menu; the repo has none yet).
- `src/components/layout/vault-switcher.tsx`: button with the current vault name
  and a chevron; menu lists vaults (check mark on current) and a final
  "Tất cả vault…" item linking to `/`. Selecting a vault → `router.push(vaultHref(name))`.
- Placement: bottom of the left sidebar (like Obsidian's vault profile); in
  `mobile-header` on mobile. Status bar shows the vault name.
- `note-preview-cache` keys by `vault + slug`.

## 5. Error handling

| Case | Behaviour |
|---|---|
| `/v/<unknown>` or invalid name (`..`, `/`, `%2F`, NUL) | `notFound()`; 404 page has a link to `/` |
| `/api/v/<unknown>/…` | 404 JSON, no disk path |
| `knowledge/` missing or empty | `/` shows the empty message |
| Vault folder deleted while open | next request 404; its service closed and removed |
| Indexing error in one vault | only that vault affected (existing backoff) |
| Corrupt snapshot in localStorage | per-field normalisation falls back to defaults |

## 6. Testing

New:
- `tests/lib/obsidian/vault-registry.test.ts` — discovery (dot dirs, files,
  symlinks excluded, ordering, missing root), `resolveVaultDir` rejects `..`,
  `/`, `\`, empty, unknown; NFC/NFD match; one cached service per vault; service
  closed when the vault disappears.
- `tests/lib/obsidian/url.test.ts` — helpers encode vault names and slugs with
  spaces, Vietnamese, `#`, `?`.
- Store: `switchVault` saves/restores per-vault fields, keeps shared fields,
  ignores the old key, prunes unknown vaults.
- `tests/components/layout/vault-switcher.test.tsx` (jsdom) — shows current
  vault, navigates on select, has the "Tất cả vault…" item.
- Vault picker page — list and empty state.
- API isolation — an asset of vault A is 404 via `/api/v/B/assets/…`; unknown
  vault → 404.

Updated:
- API, page, parser, canvas, sanitize, preview-cache tests expect the new URLs.
- `tests/app/(workspace)/…` moves to `tests/app/v/[vault]/…`.
- Golden snapshot `rich-vault.json` regenerated; the diff must contain only URL
  prefix changes (checked before accepting).

Final verification: `npm test`, `npm run lint`, `npm run build`; then a preview
dev server (4 h limit, stopped afterwards) to check `/`, switching to `demo`,
a note, a canvas, the graph, an image asset and search.

## 7. Out of scope

Creating/renaming/deleting vaults in the UI; cross-vault links; search across
vaults; reading `.obsidian/workspace.json` for initial tabs; redirects from old
URLs; migrating the old persisted state.
