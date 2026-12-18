# Pure Markdown Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Support pure Markdown links (`[label](target)`, reference-style `[label][ref]`, and `#heading` / `#^block-id` anchors) across rendering, hover preview, vault indexing, backlinks, outgoing links, graph, and vault assets.

**Architecture:** Introduce a shared relative-path-aware resolver (`resolveMarkdownTarget` + `tryResolveAssetPath`) in `web/src/lib/obsidian/markdown-link-resolver.ts`. Wire it into the `remark` rendering pipeline in `parser.ts` via `remarkEnhanceMarkdownLinks`, extend `vault-text.ts` / `vault-entry.ts` to extract Markdown links alongside wikilinks using `proseLines()`, and update `vault-assemble.ts` (`planItems` / `getSourcePlan`) to resolve Markdown links relative to `sourceNote.filePath`.

**Tech Stack:** TypeScript, Next.js 16.5, unified/remark/rehype, Vitest (Node environment).

**Spec:** [2026-12-18-pure-markdown-links-design.md](../../specs/2026-12-18-pure-markdown-links-design.md)

## Global Constraints

- Run all commands (`npm test`, `npm run lint`, `npm run build`, `npm run bench:vault`) from `web/`.
- Do not modify, delete, or commit files in `knowledge/` (tests use temp dirs or in-memory fixtures).
- Preserve existing `<img>` handling in `rehypeRewriteRelativeImages` and external URL protocols (`http`, `https`, `mailto`, `tel`, `obsidian`) in `sanitize.ts`.
- Keep pure domain logic in `web/src/lib/obsidian/` so all tests run in Vitest's default `node` environment.

## Review Focus

- Reference-style links with angle-bracketed destinations or titles (`[label][ref]` + `[ref]: <folder/my note.md> "title"`) must extract `folder/my note.md` without `< >` or `"title"`.
- Markdown links with empty fragments or query parameters (`[note](foo.md#)`, `[doc](spec.pdf?dl=1#page=2)`) must resolve cleanly without failing path lookup.
- Unresolved Markdown links in `remarkEnhanceMarkdownLinks` must render `<a data-unresolved="true" aria-disabled="true">` with NO `href` attribute (`mdast-util-to-hast` must not re-inject `href` from `node.url`).
- Relative-first precedence when duplicate filenames exist (`root/foo.md` and `sub/foo.md`, linked as `[foo](foo.md)` from `sub/index.md`) must resolve to `sub/foo.md` first.
- Incremental assembly in `vault-assemble.ts` must not serve stale `SourcePlan` results when a Markdown link's target note or asset is added/removed/moved.

---

### Task 1: Shared Markdown Target & Asset Resolver

**Files:**
- Create: `web/src/lib/obsidian/markdown-link-resolver.ts`
- Modify: `web/src/lib/obsidian/parser.ts:464-503`
- Test: `web/tests/lib/obsidian/markdown-link-resolver.test.ts`

**Interfaces:**
- Consumes: `resolveWikiLink`, `resolveCanvasLink` from `./vault`; `VaultIndex`, `ObsidianNote`, `ObsidianCanvas` from `./types`; `normalizeUnicode`, `safeDecodeURIComponent`, `stripMdExtension` from `./vault-text`.
- Produces:
  ```ts
  export type ResolvedMarkdownTarget =
    | { kind: "external" }
    | { kind: "hash"; heading: string }
    | { kind: "note"; note: ObsidianNote; heading?: string }
    | { kind: "canvas"; canvas: ObsidianCanvas }
    | { kind: "asset"; assetPath: string; fragment: string }
    | { kind: "unresolved"; targetHint: string };

  export function tryResolveAssetPath(
    rawTarget: string,
    currentRelPath: string,
    index: Pick<VaultIndex, "assetsByName">
  ): string | null;

  export function resolveMarkdownTarget(
    rawUrl: string,
    currentRelPath: string,
    index: VaultIndex
  ): ResolvedMarkdownTarget;
  ```

- [ ] **Step 1: Write the failing tests in `web/tests/lib/obsidian/markdown-link-resolver.test.ts`**

Create `web/tests/lib/obsidian/markdown-link-resolver.test.ts` covering:
- External URLs (`https://example.com`, `mailto:a@b.com`, `obsidian://open`, `//cdn.example.com`) → `{ kind: "external" }`
- Same-note hashes (`#Heading One`, `#^block-1`) → `{ kind: "hash", heading }`
- Relative note paths (`./b.md`, `../root.md`, `sub/c.md#Sec`, `My%20Note.md`, extensionless `b` and `./sub/c`)
- Relative-first precedence when `foo.md` exists at both root and `sub/foo.md` (from `sub/index.md`, `[foo](foo.md)` → `sub/foo`)
- Vault-root `/sub/c.md` path
- Path traversal `../../outside.md` → `{ kind: "unresolved", targetHint: ... }`
- Canvas links (`./board.canvas`) → `{ kind: "canvas", canvas }`
- Asset links (`./docs/spec.pdf?dl=1#page=2`, `photo.png`) → `{ kind: "asset", assetPath, fragment }`
- Missing note (`missing.md`) and missing asset (`missing.pdf`) → `{ kind: "unresolved" }`
- Empty fragment (`foo.md#`) resolves to `foo` note without empty heading

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/obsidian/markdown-link-resolver.test.ts`
Expected: FAIL with module not found `markdown-link-resolver`.

- [ ] **Step 3: Implement `web/src/lib/obsidian/markdown-link-resolver.ts` and delegate `resolveAssetPath` in `parser.ts`**

Implement `tryResolveAssetPath` and `resolveMarkdownTarget` in `web/src/lib/obsidian/markdown-link-resolver.ts`:
- Classify external schemes (`/^[a-z][a-z0-9+.-]*:/i` or `//`) and `#` hash-only targets first.
- Split `#fragment`, strip `?query` from the path part, decode via `safeDecodeURIComponent`, normalize `\` → `/` and Unicode NFC.
- Compute `relativeCandidate` from `path.posix.dirname(currentRelPath)` unless the path started with `/`; reject `..` traversal escaping vault root as `unresolved`.
- For notes/canvases: check relative candidate against `index.notesBySlug` (stripped `.md` stem) and `index.canvasesBySlug`, then fallback to `resolveWikiLink` / `resolveCanvasLink`.
- For assets: check `relativeCandidate` in `index.assetsByName` (exact then case-insensitive), then vault-root `cleanedPath`, then `basename`. Return `null` if absent.
- Update `resolveAssetPath` in `web/src/lib/obsidian/parser.ts` to call `tryResolveAssetPath(rawTarget, currentSlug, index) ?? fallbackCleaned` so `<img>` behavior is preserved without duplicating logic.

- [ ] **Step 4: Run tests to verify they pass**

Run (from `web/`): `npx vitest run tests/lib/obsidian/markdown-link-resolver.test.ts tests/lib/obsidian/parser.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/markdown-link-resolver.ts web/src/lib/obsidian/parser.ts web/tests/lib/obsidian/markdown-link-resolver.test.ts
git commit -m "feat(obsidian): add shared relative-aware markdown link resolver"
```

---

### Task 2: Render Pipeline (`remarkEnhanceMarkdownLinks`)

**Files:**
- Modify: `web/src/lib/obsidian/parser.ts` (add `remarkEnhanceMarkdownLinks` and wire it in `parseMarkdownToHtml`)
- Test: `web/tests/lib/obsidian/parser.test.ts`

**Interfaces:**
- Consumes: `resolveMarkdownTarget` from `./markdown-link-resolver`, `noteHref` and `assetHref` from `./url`, `slugifyHeading` from `./heading-slug`.
- Produces: `remarkEnhanceMarkdownLinks(currentSlug: string, index: VaultIndex)` plugin wired into `parseMarkdownToHtml` in `parser.ts`.

- [ ] **Step 1: Write failing render tests in `web/tests/lib/obsidian/parser.test.ts`**

Add a `describe("pure markdown links", ...)` block testing:
- Inline note link `[Go B](./b.md)` and formatted label `[**Bold** B](b.md#My%20Section)` → `<a href="/v/<vault>/notes/...">` with `<strong>Bold</strong>` preserved
- Reference-style link `[Ref B][ref]` + `[ref]: <./my note.md> "Title"` → resolved `<a href="/v/<vault>/notes/...">`
- Same-note heading `[Jump](#My Heading)` and block `[Block](#^blk-1)` → `href="#my-heading"` and `href="#block-blk-1"`
- Canvas link `[Board](arch.canvas)` → `<a href="/v/<vault>/notes/arch.canvas">`
- Asset link `[Spec](docs/spec.pdf#page=2)` → `<a href="/api/v/<vault>/assets/docs/spec.pdf#page=2">`
- Unresolved note `[Missing](missing.md)` and missing asset `[Missing](missing.pdf)` → `<a data-unresolved="true" aria-disabled="true">` with NO `href` attribute
- External link `[Web](https://example.com)` → unchanged `href="https://example.com"`
- Image `![Alt](img.png)` → still renders `<img src="/api/v/<vault>/assets/img.png" ...>`

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/obsidian/parser.test.ts`
Expected: FAIL on internal/unresolved markdown link assertions.

- [ ] **Step 3: Implement `remarkEnhanceMarkdownLinks` in `web/src/lib/obsidian/parser.ts`**

Walk `mdast` nodes where `node.type === "link"`. Look up `currentRelPath = index.notesBySlug[currentSlug]?.filePath ?? currentSlug`, call `resolveMarkdownTarget(node.url, currentRelPath, index)`, and:
- `external`: return unchanged.
- `hash`: set `node.url = "#" + (heading.startsWith("^") ? "block-" + heading.slice(1).trim() : slugifyHeading(heading))`.
- `note`: set `node.url = noteHref(index.vault, note.slug, hashId)`.
- `canvas`: set `node.url = noteHref(index.vault, canvas.slug)`.
- `asset`: set `node.url = assetHref(index.vault, assetPath, fragment)`.
- `unresolved`: delete `node.url` (or set `node.url = ""` / convert `node.type` or `data.hName = "a"` with `data.hProperties = { "data-unresolved": "true", "aria-disabled": "true" }` and ensure `href` is not emitted by `mdast-util-to-hast`).
Wire `.use(() => remarkEnhanceMarkdownLinks(currentSlug, index))` into `parseMarkdownToHtml`.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/obsidian/parser.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/parser.ts web/tests/lib/obsidian/parser.test.ts
git commit -m "feat(parser): resolve pure markdown links during rendering"
```

---

### Task 3: Markdown Link Extraction (`vault-text.ts` & `vault-entry.ts`)

**Files:**
- Modify: `web/src/lib/obsidian/vault-text.ts:721-765`
- Modify: `web/src/lib/obsidian/vault-entry.ts:18-22,218`
- Test: `web/tests/lib/obsidian/vault-entry.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LinkKind = "wikilink" | "markdown";
  export interface ExtractedLink {
    target: string;
    lineText: string;
    kind?: LinkKind;
  }
  export function extractLinksFromMarkdown(
    rawContent: string
  ): Array<{ target: string; lineText: string; kind: LinkKind }>;
  ```
  (`extractWikiLinksFromMarkdown` stays exported for any existing callers/tests.)

- [ ] **Step 1: Write failing extraction tests in `web/tests/lib/obsidian/vault-entry.test.ts`**

Add tests for `parseVaultEntry` / `extractLinksFromMarkdown` verifying:
- Extracts inline `[label](sub/note.md)`, `[label](<sub/my note.md> "title")`, `[label](note#sec)` with `kind: "markdown"`
- Extracts reference-style `[label][ref]` and `[ref][]` when `[ref]: target.md` is defined (and ignores unreferenced definitions or `[^fn]: ...` footnotes)
- Ignores `![alt](img.png)` (image preceded by `!`), external `https://...`, `mailto:...`, `#heading`-only links, and links inside fenced/indented code blocks or inline `` `...` ``
- Continues extracting `[[wikilink]]` with `kind: "wikilink"`

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/obsidian/vault-entry.test.ts`
Expected: FAIL (`extractLinksFromMarkdown` not defined / markdown links not extracted).

- [ ] **Step 3: Implement `extractLinksFromMarkdown` in `vault-text.ts` and wire into `vault-entry.ts`**

In `web/src/lib/obsidian/vault-text.ts`:
- Reuse `proseLines(rawContent)`, `MARKDOWN_LINK_PATTERN`, `LINK_REFERENCE_DEFINITION`, and `URL_SCHEME`.
- Skip `![...]` by checking `match.index` / preceding `!` before the matching `[` on `maskedLine`.
- Collect `[ref]: dest` definitions (`LINK_REFERENCE_DEFINITION`) and reference usages `[text][ref]` / `[ref][]` across `proseLines`, emitting `{ target, lineText, kind: "markdown" }` for internal targets (skipping empty, `#...`, `//...`, and `URL_SCHEME`).
- In `web/src/lib/obsidian/vault-entry.ts`: add `kind?: LinkKind` to `ExtractedLink` and call `extractLinksFromMarkdown(stripObsidianComments(content))` in `parseNote`.

- [ ] **Step 4: Run tests to verify they pass**

Run (from `web/`): `npx vitest run tests/lib/obsidian/vault-entry.test.ts tests/lib/obsidian/vault-text-fastpath.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/vault-text.ts web/src/lib/obsidian/vault-entry.ts web/tests/lib/obsidian/vault-entry.test.ts
git commit -m "feat(vault): extract pure markdown links during note parsing"
```

---

### Task 4: Vault Assembly, Backlinks, Outgoing Links, Graph & Full Verification

**Files:**
- Modify: `web/src/lib/obsidian/vault-assemble.ts` (`planItems`, `getSourcePlan`)
- Test: `web/tests/lib/obsidian/vault.test.ts`

**Interfaces:**
- Consumes: `ExtractedLink` (`kind`), `resolveMarkdownTarget` from `./markdown-link-resolver`.
- Produces: Updated `planItems` / `getSourcePlan` in `vault-assemble.ts` resolving `kind === "markdown"` links relative to `sourceNote.filePath`.

- [ ] **Step 1: Write failing integration tests in `web/tests/lib/obsidian/vault.test.ts`**

Add tests covering:
- `buildVaultIndex` on notes using relative `[B](./b.md)` and `[Root](../root.md#Heading)` updates `backlinksBySlug`, `outgoingLinksBySlug` (`resolved: true`), and `graph.links`
- Markdown link to an asset `[Spec](docs/spec.pdf)` does NOT appear in `outgoingLinksBySlug`, `backlinksBySlug`, or `graph.links`
- Unresolved Markdown link `[Missing](missing.md)` appears in `outgoingLinksBySlug` with `resolved: false`, while `[Missing](missing.pdf)` does not
- Incremental update (`assembleVaultIndex` with `previous`): adding/removing a target note updates the Markdown link's `resolved` status, backlinks, and graph edges

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/obsidian/vault.test.ts`
Expected: FAIL on Markdown link backlinks/outgoing/graph assertions.

- [ ] **Step 3: Update `planItems` and `getSourcePlan` in `web/src/lib/obsidian/vault-assemble.ts`**

- Pass `index` to `getSourcePlan` / `planItems`.
- When `link.kind === "markdown"`, call `resolveMarkdownTarget(link.target, sourceNote.filePath, index)`:
  - `note`: record `{ rawTarget: link.target, key: note.slug, lineText: link.lineText }`.
  - `asset` | `canvas` | `external` | `hash`: skip (do not add to `plan.items`).
  - `unresolved`: if `targetHint` ends with `.md` (case-insensitive) or has no file extension (`!path.posix.basename(targetHint).includes(".")`), record `{ rawTarget: link.target, key: null, lineText: link.lineText }`; otherwise skip.
- Ensure `getSourcePlan` does not reuse a cached `SourcePlan` when `sourceNote.filePath` or `assetsByName` changed for notes with markdown links (or bypasses stale check when markdown links are present / context changed).

- [ ] **Step 4: Run full test suite, lint, build, and benchmark**

Run (from `web/`):
```bash
npm test
npm run lint
npm run build
npm run bench:vault
```
Expected: All tests pass, lint clean, production build succeeds, and `bench:vault` shows no material regression.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/vault-assemble.ts web/tests/lib/obsidian/vault.test.ts
git commit -m "feat(vault): resolve pure markdown links in backlinks, outgoing links, and graph"
```
