# Right-click context menu: Copy path / URL / wiki-link — Design

Date: 2026-12-11
Status: approved in conversation (approach A, section 4); awaiting written-spec review.

## Goal

Right-clicking a file or folder anywhere it appears in the workspace opens a small
context menu with copy actions, like Obsidian:

| Item | File (note / canvas) | Folder |
|---|---|---|
| Copy path | vault-relative file path, e.g. `01 Projects/Plan.md` | folder path, e.g. `01 Projects` |
| Copy URL | `location.origin + noteHref(vault, slug)` | — |
| Copy wiki-link | `[[Plan]]`; `[[01 Projects/Plan]]` when the basename is not unique; canvas `[[Home.canvas]]` | — |

Surfaces: **file explorer** (files and folders), **tab bar**, **wiki-links inside a
rendered note**, **Graph view nodes**.

## Constraints

- UI primitives are `@base-ui/react` + Tailwind v4 (no Radix); follow
  `components/ui/` patterns.
- No new dependency (no toast library).
- Existing left/middle click, drag, zoom and hover behaviour on every surface must not
  change.
- Read-only viewer: the menu only copies text.

## Approach (A — one shared menu)

One store and one menu component mounted once in the workspace shell; every surface
calls `openPathMenu(event, target)`. Rejected: B (a `ContextMenu.Trigger` per surface —
four copies, and the WebGL graph still needs custom handling).

## Data

### `TreeNode.path`

`TreeNode` has `slug` only, and a slug is not always the file path (subfolder index
notes collapse to the folder slug, `vault-entry.ts`). Add `path: string`: the
vault-relative `filePath` for files, the folder path for folders. Set where the tree is
assembled; covered by vault tests. (Shared with the chat mentions spec.)

### Target

```ts
type PathMenuTarget =
  | { kind: "file"; path: string; slug: string; title: string; fileKind: "note" | "canvas" }
  | { kind: "folder"; path: string };
```

Surfaces that know only a slug (tabs, prose links, graph nodes) resolve it through a
client lookup built from the tree: `slug → TreeNode` (files). A slug with no file node
opens no menu.

## Components

- `lib/obsidian/path-menu.ts` (pure, Node-testable):
  - `buildCopyPath(target)`.
  - `buildCopyUrl(origin, vault, target)` — files only.
  - `buildWikiLink(target, basenameCounts)` — note: basename without `.md`, or the
    path without `.md` when that basename occurs more than once among notes; canvas:
    `[[<name>.canvas]]` (or `[[<path>]]` when not unique).
  - `indexTreeFiles(tree)` → `{ bySlug, basenameCounts }`.
- `stores/path-menu-store.ts` (Zustand): `{ open, x, y, target }`,
  `openPathMenu(e, target)` (calls `e.preventDefault()`, stores `clientX/Y`),
  `close()`.
- `components/layout/path-context-menu.tsx`: base-ui `Menu` rendered when `open`,
  anchored to a virtual element at `(x, y)`; items per the table above; closes on
  pick, Esc, outside click, scroll. Mounted once in `workspace-shell.tsx`.
- `components/ui/copied-toast.tsx` (tiny, local): "Copied path" / "Copied URL" /
  "Copied wiki-link", bottom-centre, `role="status"` `aria-live="polite"`, hides after
  1.5 s; a failed copy shows "Copy failed".
- `lib/clipboard.ts`: `copyText(text)` → `navigator.clipboard.writeText`; if that is
  unavailable or rejects (non-secure context), fallback to a hidden `textarea` +
  `document.execCommand("copy")`. Returns `boolean`.

## Surfaces

1. **File explorer** (`file-explorer.tsx`): `onContextMenu` on each `TreeItem` row,
   file and folder.
2. **Tab bar** (`tab-bar.tsx`): `onContextMenu` on each note/canvas tab; resolved by
   slug. Empty/graph tabs: no menu.
3. **Wiki-links in a note** (`note-prose.tsx`): one delegated `onContextMenu` on the
   prose container; acts only when the target is inside `a.internal-link`. The slug is
   parsed from `href` with the existing vault href parser in `lib/obsidian/url.ts`; an
   unresolved link (no file node) keeps the browser's native menu.
4. **Graph** (`graph-engine.ts`, `graph-view.tsx`): new callback
   `onContextMenuNode?(node, clientX, clientY)`. A `contextmenu` listener on the canvas
   runs the existing hit test; on a hit it calls `preventDefault()` and the callback;
   on a miss it does nothing. The listener is removed in `destroy()`. Pointer drag/zoom
   handling (buttons 0/1) is untouched.

## Testing

- `lib/obsidian/path-menu` — copy path for file/folder, URL encoding of segments,
  wiki-link unique vs duplicate basename, canvas extension, `indexTreeFiles`.
- `TreeNode.path` — vault assembly tests: files carry `filePath`, folders their path,
  subfolder index note keeps its real file path.
- `lib/clipboard` (jsdom) — clipboard API path and execCommand fallback.
- Components (jsdom) — right-click on explorer file/folder, tab, and an `internal-link`
  opens the menu with the right items; folder shows only Copy path; picking an item
  copies the expected text and shows the toast; non-internal link keeps native menu.
- Graph engine — `contextmenu` on a node calls `onContextMenuNode` with coordinates;
  on empty space it does not; listener removed on destroy.

## Out of scope

- Other actions (open in new tab, reveal in explorer, bookmark).
- Context menu on Canvas cards, backlinks/outgoing panes, search results, bookmarks,
  tag pane.
- Touch long-press.
