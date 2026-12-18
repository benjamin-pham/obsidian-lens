# Design Spec: Pure Markdown Links Support

Date: 2026-12-18  
Status: Draft for user review

## 1. Goal & Scope

Add first-class support for pure Markdown links (`[label](target)`, reference-style `[label][ref]` + `[ref]: target`, and `#heading` / `#^block-id` anchors) in Obsidian Lens so they behave on par with `[[wikilinks]]`:

1. **Rendering & Hover Preview**: Resolve internal note, canvas, and attachment links to `/v/<vault>/notes/<slug>` or `/api/v/<vault>/assets/<path>`, preserving inline formatting inside link labels and enabling existing client-side tab navigation and hover previews.
2. **Indexing, Backlinks, Outgoing Links & Graph**: Include internal Markdown note links in `outgoingLinksBySlug`, `backlinksBySlug`, and `graph.links`, while excluding external URLs, same-note hashes, and attachment links from the note graph.
3. **Unresolved & Extensionless Links**:
   - Unresolved internal links (including missing `.md`, `.canvas`, extensionless note targets, or missing local assets) render with `data-unresolved="true"` and `aria-disabled="true"` without `href`, matching `[[wikilink]]` behavior.
   - Extensionless internal targets (e.g. `[Note](foo)` or `[Note](./sub/foo)`) are resolved as note/canvas targets first, then as assets, and marked unresolved if nothing matches.

### Non-Goals
- Modifying files inside `knowledge/` vaults.
- Rewriting `<img>` (`![alt](path)`) behavior, which continues to be handled by `rehypeRewriteRelativeImages`.
- Changing external URL handling (`http:`, `https:`, `mailto:`, `tel:`, `obsidian:`).

---

## 2. Architecture Overview

The design introduces one shared, relative-path-aware resolution helper used by both the **Markdown renderer** (`parser.ts`) and the **vault indexer** (`vault-text.ts`, `vault-entry.ts`, `vault-assemble.ts`):

```
                 ┌─────────────────────────────┐
                 │  resolveMarkdownTarget()    │
                 │  (shared, pure, relative)   │
                 └──────────────┬──────────────┘
                                │
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
┌───────────────────┐                       ┌───────────────────┐
│  Render Pipeline  │                       │   Vault Indexer   │
│  parser.ts        │                       │  vault-text.ts    │
│  remarkEnhance-   │                       │  vault-entry.ts   │
│  MarkdownLinks    │                       │  vault-assemble   │
└───────────────────┘                       └───────────────────┘
```

---

## 3. Detailed Design

### 3.1 Shared Resolution (`resolveMarkdownTarget` & `tryResolveAssetPath`)

Add a pure helper in `web/src/lib/obsidian/` (e.g. `link-resolver.ts` or a dedicated helper imported by both `parser.ts` and `vault-assemble.ts`):

```ts
export type ResolvedMarkdownTarget =
  | { kind: "external" }
  | { kind: "hash"; heading: string }
  | { kind: "note"; note: ObsidianNote; heading?: string }
  | { kind: "canvas"; canvas: ObsidianCanvas }
  | { kind: "asset"; assetPath: string; fragment: string }
  | { kind: "unresolved"; targetHint: string };
```

**Resolution steps for `(rawUrl: string, currentRelPath: string, index: VaultIndex)`:**

1. **Trim & classify external / hash-only**:
   - Empty or `#...`: return `{ kind: "hash", heading: trimmed.slice(1).trim() }`.
   - Protocol-relative (`//...`) or explicit scheme (`^[a-z][a-z0-9+.-]*:`): return `{ kind: "external" }`.
2. **Split fragment & normalize path**:
   - Split at the first `#` into `rawPath` and `fragment`.
   - Decode `rawPath` with `safeDecodeURIComponent`, convert `\` to `/`, apply `normalizeUnicode` (NFC).
   - If `rawPath` starts with `/` (vault-root relative), strip leading `/` and resolve from vault root rather than `currentRelPath`'s directory.
   - Otherwise, compute `relativeCandidate = path.posix.normalize(`${dirname(currentRelPath)}/${rawPath}`)`. If `relativeCandidate` starts with `..` (escapes vault root), return `{ kind: "unresolved", targetHint: rawPath }`.
3. **Note / Canvas resolution**:
   - First check relative candidate against `index.notesBySlug` (via stripped `.md` stem/slug) and `index.canvasesBySlug` (when ending with `.canvas`).
   - If no relative match, fallback to `resolveWikiLink(cleanedTarget, index)` and `resolveCanvasLink(cleanedTarget, index)` (where `cleanedTarget` reattaches `#fragment` if needed for heading extraction), supporting vault-root paths and extensionless note names.
   - If a note or canvas matches, return `{ kind: "note", note, heading }` or `{ kind: "canvas", canvas }`.
4. **Asset resolution**:
   - Extract `tryResolveAssetPath(rawPath, currentRelPath, index): string | null` (shared with `resolveAssetPath` in `parser.ts` so `resolveAssetPath` remains backward-compatible for `<img>` embeds).
   - Check `relativeCandidate` in `index.assetsByName` first (and case-insensitive fallback), then vault-root `cleanedPath`, then `basename`. Return `null` when no asset exists in `index.assetsByName`.
   - If found, return `{ kind: "asset", assetPath, fragment }`.
5. **Fallback**:
   - Return `{ kind: "unresolved", targetHint: rawPath }`.

### 3.2 Render Pipeline (`parser.ts`)

Add `remarkEnhanceMarkdownLinks(currentSlug: string, index: VaultIndex)` in `web/src/lib/obsidian/parser.ts`, running in the `remark` phase alongside `remarkEnhanceWikiLinks(index)`:

- Walk `mdast` nodes where `node.type === "link"` (which covers both inline `[text](url)` and reference-style `[text][ref]` + `[ref]: url` resolved by `remark-parse`).
- Preserve `node.children` so rich inline formatting inside labels (`[**bold**](note.md)`, `` [`code`](note.md) ``) renders intact.
- Resolve `node.url` using `resolveMarkdownTarget(node.url, currentRelPath, index)` where `currentRelPath = index.notesBySlug[currentSlug]?.filePath ?? currentSlug`:
  - `external`: leave `node` untouched; `sanitize.ts` enforces allowed protocols (`http`, `https`, `mailto`, `tel`, `obsidian`).
  - `hash`: set `node.url` to `#${blockOrHeadingId}` using `^block-id` → `block-...` and `slugifyHeading(heading)`.
  - `note`: set `node.url = noteHref(index.vault, note.slug, hashSlice)`. Because the resulting `href` begins with `/v/<vault>/notes/`, existing client-side tab routing and hover previews (`a[href^="/v/<vault>/notes/"]` in `url.ts`) work automatically.
  - `canvas`: set `node.url = noteHref(index.vault, canvas.slug)`.
  - `asset`: set `node.url = assetHref(index.vault, assetPath, fragment)`.
  - `unresolved`: convert to an unresolved anchor (`data.hName = "a"`, `data.hProperties = { "data-unresolved": "true", "aria-disabled": "true" }`, clearing `node.url` / omitting `href`), matching `remarkEnhanceWikiLinks`.
- `rehypeRewriteRelativeImages` continues to handle `<img>` nodes only.

### 3.3 Vault Indexing, Backlinks, Outgoing Links & Graph (`vault-text.ts`, `vault-entry.ts`, `vault-assemble.ts`)

1. **Link Extraction (`vault-text.ts`, `vault-entry.ts`)**:
   - Extend link extraction to `extractLinksFromMarkdown(rawContent)` returning `Array<{ target: string; lineText: string; kind: "wikilink" | "markdown" }>` (keeping `extractWikiLinksFromMarkdown` as a compatible wrapper if needed by existing callers/tests).
   - Continue scanning `proseLines(rawContent)` (which masks inline code and skips fenced/indented code blocks) to preserve `bench:vault` performance.
   - Extract `[[wikilink]]` with `kind: "wikilink"`.
   - Extract Markdown links (`kind: "markdown"`) using `MARKDOWN_LINK_PATTERN` and `LINK_REFERENCE_DEFINITION` (excluding footnotes `[^x]:` and image syntax `![alt](url)` where `!` precedes `[`), skipping external schemes and `#`-only anchors.
   - For reference-style links `[label][ref]` or `[ref][]`, emit a link entry only when `[ref]` is actually referenced in prose and resolves to a definition `[ref]: dest`.
2. **Assembly & Graph (`vault-assemble.ts`)**:
   - Update `getSourcePlan(sourceNote, links, ...)` to handle both `kind: "wikilink"` and `kind: "markdown"`:
     - `wikilink`: keep existing `resolver.resolve(link.target)` (preserving target-level memoization).
     - `markdown`: call `resolveMarkdownTarget(link.target, sourceNote.filePath, index)`:
       - `note`: emit `OutgoingLinkItem` (`exists: true`), `BacklinkItem` on the target note, and `GraphLink` (`sourceNote.slug` → `targetNote.slug`).
       - `asset`, `canvas`, `external`, `hash`: do not emit into `outgoingLinksBySlug`, `backlinksBySlug`, or `graphLinks`.
       - `unresolved`: if `targetHint` ends with `.md` (case-insensitive) or has no file extension, emit `OutgoingLinkItem` with `exists: false` (matching unresolved wikilinks); otherwise (e.g. missing `.pdf` / `.png`), omit from note outgoing links.
   - Incremental assembly: `SourcePlan` caching remains valid when only unrelated note bodies change and the resolution context (`notesBySlug`, `assetsByName`) is unchanged.

---

## 4. Verification Plan

1. **Unit tests — Resolution (`tests/lib/obsidian/`)**:
   - External URLs, `#heading`, `#^block-id`, relative `./` & `../` paths, vault-root `/...` paths, URL-encoded `%20`, Unicode NFC, extensionless note targets, relative-first precedence when duplicate names exist, `.canvas` targets, asset targets with `#page=2`, missing notes/assets, and `..` path traversal.
2. **Unit tests — Rendering (`tests/lib/obsidian/parser.test.ts`)**:
   - Inline links with formatted labels, reference-style links, same-note hashes, note/canvas/asset hrefs, unresolved links (`data-unresolved="true"`, `aria-disabled="true"`, no `href`), and non-interference with `![alt](img.png)`.
3. **Unit tests — Indexing & Graph (`tests/lib/obsidian/vault-text.test.ts`, `vault.test.ts`)**:
   - Extraction of inline and reference Markdown links while ignoring code blocks, inline code, images, external URLs, and `#` anchors.
   - `backlinksBySlug`, `outgoingLinksBySlug`, `graph.links` accuracy for relative Markdown links, exclusion of asset links from graph/backlinks, and incremental updates when target notes are added/removed.
4. **Suite & Benchmark**:
   - Run `npm test`, `npm run lint`, `npm run build`, and `npm run bench:vault` from `web/`.
