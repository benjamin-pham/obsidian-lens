# Phase 1: Obsidian Reading UX & Full Syntax Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the Next.js Obsidian viewer (`web/`) with full Obsidian reading syntax (`%%comment%%`, `==highlight==`, collapsible callouts, image resize, PDF/video/audio embeds, `#Heading` & `#^block-id` embeds, inline `#tags`), an on-demand note API with Hover Page Preview, and Reading UX components (Breadcrumb, Properties, Image Lightbox, Code Copy, Outline Scroll-spy, Status Bar).

**Architecture:** Keep all Markdown parsing server-side in `unified` (`web/src/lib/obsidian/parser.ts`) and metadata indexing in `vault.ts`. Add `GET /api/notes/[...slug]` backed by the same indexer/parser to power client-cached Hover Page Preview (and later Phase 3 Multi-tab). Keep client interactions modular across small, single-purpose components wired into `NoteReader`, `RightSidebar`, `QuickSwitcher`, and `WorkspaceShell`.

**Tech Stack:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS v4, `shadcn/ui` (`@base-ui/react`), Zustand v5, `unified` / `remark` / `rehype`, `gray-matter`, Vitest.

**Spec:** [2026-12-08-phase1-obsidian-reading-ux-design.md](file:///mnt/01DD69ADA01592D0/Programing/obsidiandemo/docs/superpowers/specs/2026-12-08-phase1-obsidian-reading-ux-design.md)

## Global Constraints

- **100% pure Obsidian syntax compatibility:** Never require custom syntax in `brainspace/`; all existing GFM, KaTeX, Shiki, Mermaid, Callouts, `[[wikilinks]]`, `![[embeds]]`, and YAML frontmatter tests must keep passing.
- **Server-first parsing:** Keep `unified`, `shiki`, and `gray-matter` strictly server-side; never import them into `"use client"` components.
- **Draft & prototype safety:** `draft: true` notes must never appear in `VaultIndex` or `GET /api/notes/[...slug]`; use `Object.hasOwn` for slug map lookups.
- **Test runner:** All tests run from `web/` via `npm test` (`vitest run`); build check via `npm run build`.
- **Commit author:** Use repository git config (`git -c user.name="Antigravity" -c user.email="agent@local"` if user identity is unset in the sandbox).

## Review Focus

1. **Unclosed `%%` / `==` or markers inside code:** `%%` and `==` inside fenced code or inline code must stay literal; an unclosed `%%` must not swallow subsequent fenced code blocks. *(Pinned in Task 2)*
2. **Inline `#tag` false positives:** Purely numeric `#123`, URL fragments `https://example.com/a#sec`, and `#tag` inside code/comments must NOT be extracted as tags or turned into buttons. *(Pinned in Tasks 1 & 2)*
3. **YAML `Date`, `null`, and `draft: true` serialization:** `Date` frontmatter values must serialize to JSON-safe strings (`YYYY-MM-DD` or ISO), `draft: true` must return `404` on `/api/notes/[...slug]`, and `draft` must be hidden in `NoteProperties`. *(Pinned in Tasks 1 & 5)*
4. **Heading section extraction with subheadings & code comments:** `![[note#Parent]]` must include nested `### Child` headings and ignore `# comment` inside fenced code blocks, stopping only at the next heading of level `<=` target. *(Pinned in Task 4)*
5. **Hover preview race conditions & nesting:** Moving rapidly across links must abort stale fetches via `AbortController`, links inside a preview popover must not open nested popovers, and touch events must be ignored. *(Pinned in Tasks 5 & 8)*

## File Structure

- **Modify:**
  - `web/src/lib/obsidian/types.ts` — Add `frontmatter`, `wordCount`, `charCount` to `ObsidianNote`, add `NoteApiResponse`.
  - `web/src/lib/obsidian/vault.ts` — Normalize JSON-safe `frontmatter`, extract inline `#tags`, compute `wordCount`/`charCount`.
  - `web/src/lib/obsidian/parser.ts` — Add `%%comment%%`, `==highlight==`, collapsible callouts, image resize, PDF/video/audio embeds, `^block-id` anchors, `#Heading` & `#^block-id` embeds, inline `#tag` buttons.
  - `web/src/stores/workspace-store.ts` — Add `readableLineLength`, `propertiesCollapsed`, `commandInitialQuery`, `openQuickSwitcherWithQuery`, `expandFolder`, `toggleReadableLineLength`, `togglePropertiesCollapsed`.
  - `web/src/components/search/quick-switcher.tsx` — Index `#<tag>` in `searchValue`, sync controlled query with `commandInitialQuery`.
  - `web/src/components/obsidian/note-reader.tsx` — Integrate `NoteBreadcrumb`, `NoteProperties`, `HoverPreview`, `ImageLightbox`, Code Copy button, inline `#tag` click handler, `readableLineLength`.
  - `web/src/components/obsidian/vault-page.tsx` — Pass `notes` into `NoteReader`, update `EMPTY_VAULT_NOTE` defaults.
  - `web/src/components/layout/right-sidebar.tsx` — Add `IntersectionObserver` Outline scroll-spy against `#workspace-main-scroll`.
  - `web/src/components/layout/workspace-shell.tsx` — Add `id="workspace-main-scroll"` to `<main>`, render `StatusBar`.
  - `web/src/app/globals.css` — Styles for `<mark class="obsidian-highlight">`, `<details data-callout>`, `.obsidian-inline-tag`, `.obsidian-media-embed`, `.obsidian-embed-header`, `.obsidian-code-copy`.
- **Create:**
  - `web/src/app/api/notes/[...slug]/route.ts` — On-demand note JSON endpoint.
  - `web/src/app/api/notes/[...slug]/__tests__/route.test.ts` — API route tests.
  - `web/src/lib/obsidian/note-preview-cache.ts` — Client-side LRU cache (`max = 50`) + abortable fetcher for `NoteApiResponse`.
  - `web/src/lib/obsidian/__tests__/note-preview-cache.test.ts` — Cache & abort tests.
  - `web/src/components/obsidian/note-breadcrumb.tsx` — Folder breadcrumb with FileExplorer reveal/navigation.
  - `web/src/components/obsidian/note-properties.tsx` — Collapsible YAML Properties table with typed values & clickable tags/links.
  - `web/src/components/obsidian/image-lightbox.tsx` — Zoomable image Dialog.
  - `web/src/components/obsidian/hover-preview.tsx` — Portal-based HTML hover preview popover.
  - `web/src/components/layout/status-bar.tsx` — Desktop bottom status bar (backlinks, words, chars, readable line length toggle).

---

### Task 1: Extend ObsidianNote Types & Vault Indexer

**Files:**
- Modify: `web/src/lib/obsidian/types.ts:1-68`
- Modify: `web/src/lib/obsidian/vault.ts:37-100,450-480`
- Test: `web/src/lib/obsidian/__tests__/vault.test.ts`

**Interfaces:**
- Produces:
  - `ObsidianNote`: adds `frontmatter: Record<string, unknown>`, `wordCount: number`, `charCount: number`.
  - `NoteApiResponse` in `types.ts`: `{ slug: string; title: string; tags: string[]; description?: string; html: string; headings: HeadingItem[]; backlinks: BacklinkItem[] }`.
  - `extractInlineTags(rawContent: string): string[]` (exported from `vault.ts` for reuse/testing).
  - `countNoteStats(rawContent: string): { wordCount: number; charCount: number }` (exported from `vault.ts`).

- [ ] **Step 1: Write the failing tests in `web/src/lib/obsidian/__tests__/vault.test.ts`**

Add tests covering:
- `frontmatter` JSON-safe normalization: YAML `Date` (`2026-12-08`) becomes `"2026-12-08"`, timestamps become ISO string, arrays/booleans/numbers/nulls preserved, `undefined` stripped.
- `extractInlineTags`: extracts `#project`, `#dev/nextjs`, `#tiếng-việt`; ignores `#123`, `https://a.com/x#frag`, tags inside `` `#code` ``, fenced code blocks, and `%% #hidden %%`; merges and deduplicates with `frontmatter.tags`.
- `countNoteStats`: counts Unicode words and characters after stripping `%%...%%` comments.

```ts
it("normalizes frontmatter, extracts inline tags, and computes word/char stats", async () => {
  // Fixture note with Date frontmatter, frontmatter tags, inline #dev/web & #tiếng-việt,
  // plus false positives: #123, https://example.com/#frag, `#in-code`, ```\n#in-fence\n```, %% #in-comment %%
  expect(note.frontmatter.date).toBe("2026-12-08");
  expect(note.frontmatter.published).toBe(true);
  expect(note.tags).toEqual(["meta-tag", "dev/web", "tiếng-việt"]);
  expect(note.wordCount).toBeGreaterThan(0);
  expect(note.charCount).toBeGreaterThan(note.wordCount);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/vault.test.ts`
Expected: FAIL because `frontmatter`, `wordCount`, `charCount` are missing and inline tags are not extracted.

- [ ] **Step 3: Update `types.ts` and implement normalization, `extractInlineTags`, and `countNoteStats` in `vault.ts`**

- In `web/src/lib/obsidian/types.ts`: add `frontmatter`, `wordCount`, `charCount` to `ObsidianNote` and export `NoteApiResponse`.
- In `web/src/lib/obsidian/vault.ts`:
  - Add `normalizeFrontmatterValue(value: unknown): unknown` converting `Date` (exact UTC midnight → `YYYY-MM-DD`, otherwise `toISOString()`), recursively normalizing arrays and plain objects, dropping `undefined` entries.
  - Export `stripObsidianComments(rawContent: string): string` (shared helper or local) skipping fenced/inline code.
  - Export `extractInlineTags(rawContent: string): string[]`: skip fenced code, inline code, comments, and URLs; match `(^|[\s([{-])#([\p{L}_][\p{L}\p{N}_/-]*)/gu` (also allow leading digits only if followed by a letter/underscore/slash, rejecting purely numeric `#\d+`).
  - Export `countNoteStats(rawContent: string): { wordCount: number; charCount: number }`: strip comments, count `[\p{L}\p{N}]+` matches for `wordCount`, and non-control trimmed length for `charCount`.
  - Populate `frontmatter`, merged `tags`, `wordCount`, `charCount` on each `ObsidianNote` in `buildVaultIndex`.
- Update `EMPTY_VAULT_NOTE` in `web/src/components/obsidian/vault-page.tsx` with `frontmatter: {}, wordCount: 0, charCount: 0` so TypeScript stays green.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/vault.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/types.ts web/src/lib/obsidian/vault.ts web/src/lib/obsidian/__tests__/vault.test.ts web/src/components/obsidian/vault-page.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(obsidian): index normalized frontmatter, inline tags, and note stats"
```

---

### Task 2: Obsidian Comments (`%%`), Highlights (`==`) & Inline `#tags` in Parser

**Files:**
- Modify: `web/src/lib/obsidian/parser.ts`
- Test: `web/src/lib/obsidian/__tests__/parser.test.ts`

**Interfaces:**
- Consumes: `VaultIndex` from Task 1.
- Produces:
  - `parseNoteMarkdown` strips `%%...%%` comments (inline + multiline), renders `==text==` as `<mark class="obsidian-highlight">text</mark>`, and renders inline `#tag` as `<button type="button" class="obsidian-inline-tag" data-tag="tag">#tag</button>`.

- [ ] **Step 1: Write the failing tests in `web/src/lib/obsidian/__tests__/parser.test.ts`**

Add tests for:
1. Inline `%%hidden%%` and multiline `%%\nsecret\n%%` are stripped from HTML, while `%%literal%%` inside inline code and fenced code blocks stays intact, and an unclosed `%%` does not swallow a following fenced code block.
2. `==important text==` renders `<mark class="obsidian-highlight">important text</mark>`, while `==not highlighted==` inside inline/fenced code stays literal.
3. Inline `#dev/nextjs` renders `<button type="button" class="obsidian-inline-tag" data-tag="dev/nextjs">#dev/nextjs</button>`, while `#123`, `https://example.com/a#sec`, and `` `#code-tag` `` are NOT turned into buttons.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement comment stripping, highlight rehype/remark transform, and inline tag rehype transform in `web/src/lib/obsidian/parser.ts`**

- Add `stripCommentsOutsideCode(rawContent: string): string` called at the start of `parseNoteMarkdown` (before `preprocessEmbeds`). Track fenced code blocks (` ``` ` / `~~~`) and inline backtick spans; handle inline `%%...%%` and multiline `%%...%%` (if a `%%` opens without a closing `%%` before a fenced code block or EOF, only strip up to that boundary so fenced code is never swallowed).
- Add `rehypeObsidianHighlights()` walking HAST text nodes outside `pre`, `code`, `script`, `style`, splitting matches of `==([^\n=](?:[^\n]*?[^\n=])?)==` into `<mark class="obsidian-highlight">` elements.
- Add `rehypeObsidianInlineTags()` walking HAST text nodes outside `pre`, `code`, `a`, `button`, `script`, `style`, replacing valid Obsidian inline tags (rejecting purely numeric `#\d+` and URLs) with `<button type="button" class="obsidian-inline-tag" data-tag="...">`.
- Wire both rehype plugins after `rehypeRestoreMermaidAfterPrettyCode` and before `rehypeStringify`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: PASS (including all existing regression tests)

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/parser.ts web/src/lib/obsidian/__tests__/parser.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(parser): support Obsidian comments, highlights, and inline tag buttons"
```

---

### Task 3: Collapsible Callouts, Image Resize & Media Embeds in Parser

**Files:**
- Modify: `web/src/lib/obsidian/parser.ts`
- Test: `web/src/lib/obsidian/__tests__/parser.test.ts`

**Interfaces:**
- Produces:
  - Collapsible callouts (`> [!tip]+` / `> [!warning]-`) rendered as `<details data-callout="..." open?>` with `<summary class="callout-title">`.
  - Resized images (`![[img.png|300]]`, `![[img.png|300x200]]`, `![diagram|400](./img.png)`) with `width`, optional `height`, `data-zoomable="true"`, and clean `alt`.
  - PDF (`![[doc.pdf#page=2]]`), video (`.mp4`/`.webm`), and audio (`.mp3`/`.wav`/`.ogg`) rendered as semantic media embeds (`<iframe>`, `<video controls>`, `<audio controls>`).

- [ ] **Step 1: Write the failing tests in `web/src/lib/obsidian/__tests__/parser.test.ts`**

Add tests for:
1. `> [!tip]+ Open Title\n> body` renders `<details ... open>` with `<summary class="callout-title">`; `> [!warning]- Closed Title\n> body` renders `<details ...>` without `open`; standard `> [!note] Plain\n> body` remains a non-`<details>` element.
2. `![[photo.png|300]]` renders `<img ... width="300" data-zoomable="true">` with `alt="photo.png"`; `![[photo.png|300x200]]` sets both `width="300"` and `height="200"`; `![My Diagram|400](./photo.png)` sets `alt="My Diagram"` and `width="400"`.
3. `![[guide.pdf#page=3]]` renders `.obsidian-pdf-embed` containing `<iframe src="/api/assets/guide.pdf#page=3" ...>` and a fallback link; `![[demo.mp4]]` renders `<video controls ...>`; `![[voice.mp3]]` renders `<audio controls ...>`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement collapsible callouts, image sizing, and media embeds in `web/src/lib/obsidian/parser.ts`**

- Add `rehypeCollapsibleCallouts()`: inspect elements with `data-callout` and `data-callout-fold` (`"+"` or `"-"`). Convert container `tagName` to `"details"`, set `properties.open = true` when fold is `"+"`, and convert the `.callout-title` child `tagName` to `"summary"`.
- In `resolveEmbedReplacement`:
  - Preserve `#page=...` fragment for `.pdf` embeds and emit a placeholder with `<div class="obsidian-media-embed obsidian-pdf-embed"><iframe src="..." title="..." loading="lazy"></iframe><div class="obsidian-media-caption"><a href="..." target="_blank" rel="noopener noreferrer">...</a></div></div>`.
  - For `.mp4`/`.webm` emit `<div class="obsidian-media-embed"><video controls preload="metadata" src="..."></video></div>`.
  - For `.mp3`/`.wav`/`.ogg` emit `<div class="obsidian-media-embed"><audio controls preload="metadata" src="..."></audio></div>`.
  - For images with dimension alias (`300` or `300x200`), pass the dimension token via alt suffix (`alt|300` or `photo.png|300`) so `rehypeRewriteRelativeImages` handles both `![[img|300]]` and `![alt|300](./img.png)` uniformly.
- In `rehypeRewriteRelativeImages`: parse trailing `|(\d+)(?:x(\d+))?$` from `node.properties.alt`, apply `width`, optional `height`, clean `alt`, and set `data-zoomable="true"` on every `<img>`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/parser.ts web/src/lib/obsidian/__tests__/parser.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(parser): support collapsible callouts, image resize, and media embeds"
```

---

### Task 4: Block IDs (`^block-id`) & Heading/Block Section Embeds in Parser

**Files:**
- Modify: `web/src/lib/obsidian/parser.ts`
- Test: `web/src/lib/obsidian/__tests__/parser.test.ts`

**Interfaces:**
- Produces:
  - Blocks ending with ` ^block-id` receive `id="block-<id>"` and have `^block-id` stripped from visible output.
  - `[[note#^block-id]]` and `[[#^block-id]]` resolve to `#block-<id>` anchors.
  - `![[note#Heading]]` extracts only that heading section (including nested subheadings, ignoring `#` in fenced code); `![[note#^block-id]]` extracts only that block; missing sections render `.obsidian-embed-missing`.
  - Note embeds include `.obsidian-embed-header` with source note title and link.

- [ ] **Step 1: Write the failing tests in `web/src/lib/obsidian/__tests__/parser.test.ts`**

Add tests for:
1. Paragraph/list item ending with ` ^my-block-1` renders `id="block-my-block-1"` and does not show `^my-block-1` in text; `[[target#^my-block-1]]` links to `/notes/target#block-my-block-1`; `[[#^my-block-1]]` links to `#block-my-block-1`.
2. `![[target#Parent]]` includes `## Parent`, its body, a nested `### Child`, and `# comment` inside a fenced code block, and stops before the next `## Sibling`.
3. `![[target#^my-block-1]]` embeds only the matching block; `![[target#Nonexistent]]` renders `.obsidian-embed-missing` with `"Section not found"`.
4. Embedded note wrapper includes `.obsidian-embed-header` linking to the source note.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement block ID anchoring, wikilink block hrefs, and section/block extraction in `web/src/lib/obsidian/parser.ts`**

- Add `extractHeadingSection(rawContent: string, targetHeading: string): string | null`: scan lines tracking code fences, match heading whose `slugifyHeading(text)` equals `slugifyHeading(targetHeading)`, capture until the next heading of level `<=` matched level.
- Add `extractBlockById(rawContent: string, blockId: string): string | null`: scan blocks outside code fences for a line ending with `\s+\^${blockId}\s*$` (capturing the paragraph or list item containing it).
- Add `rehypeAttachBlockIds()`: walk block elements (`p`, `li`, `blockquote`, `h1`–`h6`), check if trailing text node ends with `\s+\^([a-zA-Z0-9-]+)\s*$`, set `node.properties.id = "block-" + id`, and trim the `^id` suffix from that text node.
- Update `remarkEnhanceWikiLinks`: when hash target starts with `^`, generate `#block-${id}` instead of `#${slugifyHeading(...)}`.
- Update `resolveEmbedReplacement`: if `resolveWikiLink` returns `heading`, slice `targetNote.rawContent` via `extractBlockById` (when `heading.startsWith("^")`) or `extractHeadingSection`; wrap resolved embed HTML with `.obsidian-embed-header` linking to `/notes/${encodePathSegments(targetNote.slug)}${hash}`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/lib/obsidian/__tests__/parser.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/obsidian/parser.ts web/src/lib/obsidian/__tests__/parser.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(parser): support block IDs, block links, and heading/block section embeds"
```

---

### Task 5: On-demand Note API (`GET /api/notes/[...slug]`) & Client Preview Cache

**Files:**
- Create: `web/src/app/api/notes/[...slug]/route.ts`
- Create: `web/src/app/api/notes/[...slug]/__tests__/route.test.ts`
- Create: `web/src/lib/obsidian/note-preview-cache.ts`
- Create: `web/src/lib/obsidian/__tests__/note-preview-cache.test.ts`

**Interfaces:**
- Consumes: `NoteApiResponse` (Task 1), `buildVaultIndex`, `getNoteBySlug`, `getBacklinksForSlug`, `parseNoteMarkdown`, `decodeSlugSegments`.
- Produces:
  - `GET /api/notes/[...slug]` returning `NoteApiResponse` (200) or `{ error: "Note not found" }` (404).
  - `fetchNotePreview(slug: string, signal?: AbortSignal): Promise<NoteApiResponse>` and `clearNotePreviewCache(): void` in `web/src/lib/obsidian/note-preview-cache.ts`.

- [ ] **Step 1: Write the failing tests for route handler and preview cache**

- `web/src/app/api/notes/[...slug]/__tests__/route.test.ts`:
  - Returns 200 with `{ slug, title, tags, html, headings, backlinks }` for a valid note (including nested folder & Unicode slug).
  - Returns 404 for unknown slug, prototype key (`toString`), and `draft: true` note.
- `web/src/lib/obsidian/__tests__/note-preview-cache.test.ts`:
  - Second call for same slug returns cached value without calling `fetch` again.
  - Evicts oldest entry when exceeding 50 items (LRU).
  - Propagates `AbortError` when `AbortSignal` is aborted and does not cache failed requests.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd web && npx vitest run src/app/api/notes/ src/lib/obsidian/__tests__/note-preview-cache.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `route.ts` and `note-preview-cache.ts`**

- `web/src/app/api/notes/[...slug]/route.ts`:
  - Export `createNoteGetHandler(vaultDir?: string)` (for clean unit testing with temp vault dirs, matching `/api/assets` pattern) and `export const GET = createNoteGetHandler()`.
  - Decode `params.slug` with `decodeSlugSegments`, resolve note via `getNoteBySlug`, return 404 if missing.
  - Parse markdown + backlinks and return `NextResponse.json(payload, { headers: { "Cache-Control": ... } })` (`no-store` in development, `public, max-age=60, stale-while-revalidate=300` in production).
- `web/src/lib/obsidian/note-preview-cache.ts`:
  - Maintain `Map<string, NoteApiResponse>` with `MAX_CACHE_SIZE = 50` (refresh key order on hit, evict oldest on insert).
  - Fetch `/api/notes/${encodePathSegments(slug)}` with `signal`; throw on `!res.ok`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/app/api/notes/ src/lib/obsidian/__tests__/note-preview-cache.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/app/api/notes/ web/src/lib/obsidian/note-preview-cache.ts web/src/lib/obsidian/__tests__/note-preview-cache.test.ts
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(api): add on-demand note preview endpoint and LRU client cache"
```

---

### Task 6: Extend Workspace Store & QuickSwitcher `#tag` Filtering

**Files:**
- Modify: `web/src/stores/workspace-store.ts`
- Modify: `web/src/stores/__tests__/workspace-store.test.ts`
- Modify: `web/src/components/search/quick-switcher.tsx`

**Interfaces:**
- Produces (on `useWorkspaceStore`):
  - Persisted: `readableLineLength: boolean` (default `true`), `propertiesCollapsed: boolean` (default `false`).
  - Transient: `commandInitialQuery: string` (default `""`).
  - Actions: `openQuickSwitcherWithQuery(query: string)`, `expandFolder(folderPath: string)` (expands folder and all ancestor segments), `setLeftSidebarOpen(open: boolean)`, `toggleReadableLineLength()`, `togglePropertiesCollapsed()`.

- [ ] **Step 1: Write the failing tests in `web/src/stores/__tests__/workspace-store.test.ts`**

Add tests for:
- `openQuickSwitcherWithQuery("#dev")` sets `commandOpen: true` and `commandInitialQuery: "#dev"`; `setCommandOpen(false)` clears `commandInitialQuery` to `""`.
- `expandFolder("projects/web/notes")` adds `"projects"`, `"projects/web"`, `"projects/web/notes"` to `expandedFolders` without duplicates.
- `toggleReadableLineLength()` and `togglePropertiesCollapsed()` toggle and persist via `partialize` (while `commandInitialQuery` is excluded from persistence).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd web && npx vitest run src/stores/__tests__/workspace-store.test.ts`
Expected: FAIL

- [ ] **Step 3: Update `workspace-store.ts` and `quick-switcher.tsx`**

- Implement the new state fields and actions in `web/src/stores/workspace-store.ts` and add `readableLineLength` & `propertiesCollapsed` to `partialize`.
- Update `web/src/components/search/quick-switcher.tsx`:
  - Include `...note.tags.map((t) => "#" + t)` in `searchValue` so `#tag` queries match accurately.
  - Control `<CommandInput value={search} onValueChange={setSearch} />`; sync `search` from `commandInitialQuery` whenever `commandOpen` opens, and reset `search` when closed.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd web && npx vitest run src/stores/__tests__/workspace-store.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace-store.ts web/src/stores/__tests__/workspace-store.test.ts web/src/components/search/quick-switcher.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(store): add reading preferences, folder reveal, and QuickSwitcher tag query"
```

---

### Task 7: Reading UX Components — Breadcrumb, Properties, Lightbox, Status Bar & CSS

**Files:**
- Create: `web/src/components/obsidian/note-breadcrumb.tsx`
- Create: `web/src/components/obsidian/note-properties.tsx`
- Create: `web/src/components/obsidian/image-lightbox.tsx`
- Create: `web/src/components/layout/status-bar.tsx`
- Modify: `web/src/app/globals.css`

**Interfaces:**
- Consumes: `ObsidianNote`, `NoteSummary`, `useWorkspaceStore` (Tasks 1 & 6).
- Produces:
  - `NoteBreadcrumb({ filePath, title, notes }: { filePath: string; title: string; notes: NoteSummary[] })`
  - `NoteProperties({ frontmatter, notes }: { frontmatter: Record<string, unknown>; notes: NoteSummary[] })`
  - `ImageLightbox({ src, alt, onClose }: { src: string | null; alt: string; onClose: () => void })`
  - `StatusBar({ backlinksCount, wordCount, charCount }: { backlinksCount: number; wordCount: number; charCount: number })`

- [ ] **Step 1: Create `NoteBreadcrumb` (`web/src/components/obsidian/note-breadcrumb.tsx`)**

Split `filePath` (without `.md`) into folder segments + current title. Clicking a folder segment calls `expandFolder(segmentPath)`, calls `setLeftSidebarOpen(true)`, and navigates to `encodeNoteHref(segmentPath)` if a note with `slug === segmentPath` exists in `notes`.

- [ ] **Step 2: Create `NoteProperties` (`web/src/components/obsidian/note-properties.tsx`)**

Filter out `draft`; return `null` if no visible entries remain. Render inside `shadcn/ui` `Collapsible` synced to `propertiesCollapsed`. Render typed values: `tags` as clickable `#tag` `Badge`s (`openQuickSwitcherWithQuery("#" + tag)`), `boolean` as read-only checkbox, `number`/`date`/`array`/`string` (rendering `https?://` as external `<a>` and `[[target]]` as internal `<Link>` when matching a note in `notes`).

- [ ] **Step 3: Create `ImageLightbox` (`web/src/components/obsidian/image-lightbox.tsx`)**

Render `shadcn/ui` `Dialog` open when `src !== null`, displaying the image with Zoom In (+25% up to 300%), Zoom Out (-25% down to 50%), Reset (100%) controls, and caption `alt`.

- [ ] **Step 4: Create `StatusBar` (`web/src/components/layout/status-bar.tsx`)**

Desktop-only (`hidden md:flex h-6 shrink-0 items-center justify-end gap-4 border-t border-border bg-sidebar px-3 text-[11px] text-muted-foreground`) showing `{backlinksCount} backlinks`, `{wordCount} words`, `{charCount} characters`, and a toggle button for `readableLineLength`.

- [ ] **Step 5: Add Obsidian Reading CSS to `web/src/app/globals.css`**

Add styles for:
- `.obsidian-highlight` (`<mark>` soft amber highlight in Light/Dark mode)
- `details[data-callout]` & `summary.callout-title` (chevron indicator rotation on `[open]`)
- `.obsidian-inline-tag` (subtle pill button matching Obsidian tags)
- `.obsidian-media-embed`, `.obsidian-pdf-embed iframe` (`h-[520px] w-full rounded-md border`), `.obsidian-video-embed`, `.obsidian-audio-embed`
- `.obsidian-embed` & `.obsidian-embed-header` (left accent border + muted source title bar)
- `.obsidian-code-copy` (absolute top-right button on `pre`)

- [ ] **Step 6: Verify TypeScript compilation**

Run: `cd web && npx tsc --noEmit`
Expected: 0 errors

- [ ] **Step 7: Commit**

```bash
git add web/src/components/obsidian/note-breadcrumb.tsx web/src/components/obsidian/note-properties.tsx web/src/components/obsidian/image-lightbox.tsx web/src/components/layout/status-bar.tsx web/src/app/globals.css
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): add NoteBreadcrumb, NoteProperties, ImageLightbox, StatusBar, and Obsidian styles"
```

---

### Task 8: HoverPreview, NoteReader Integration, Outline Scroll-spy & Full Verification

**Files:**
- Create: `web/src/components/obsidian/hover-preview.tsx`
- Modify: `web/src/components/obsidian/note-reader.tsx`
- Modify: `web/src/components/obsidian/vault-page.tsx`
- Modify: `web/src/components/layout/right-sidebar.tsx`
- Modify: `web/src/components/layout/workspace-shell.tsx`

**Interfaces:**
- Consumes: `fetchNotePreview` (Task 5), `NoteBreadcrumb`, `NoteProperties`, `ImageLightbox`, `StatusBar` (Task 7), `useWorkspaceStore` (Task 6).
- Produces: Complete Phase 1 Reading UX integrated across `NoteReader`, `RightSidebar`, and `WorkspaceShell`.

- [ ] **Step 1: Create `HoverPreview` (`web/src/components/obsidian/hover-preview.tsx`)**

- Props: `{ containerRef: React.RefObject<HTMLElement | null> }`.
- Attach `pointerover` / `pointerout` delegation on `containerRef.current` for `a[href^="/notes/"]` without `data-unresolved="true"`. Ignore `e.pointerType === "touch"`.
- Open after 300ms delay; close after 150ms delay (cancel close when pointer enters popover).
- Fetch via `fetchNotePreview(slug, controller.signal)`; abort previous request on target change or unmount.
- Render via `createPortal(..., document.body)` with viewport-clamped `fixed` position (`w-[400px] max-w-[calc(100vw-2rem)] max-h-[340px]`).
- If link href has `#hash`, scroll the matching element inside the popover into view once HTML mounts. Never attach `HoverPreview` to the popover's own content (prevents nested previews).

- [ ] **Step 2: Wire Reading UX into `NoteReader` (`web/src/components/obsidian/note-reader.tsx`) & `VaultNotePage` (`web/src/components/obsidian/vault-page.tsx`)**

- Add `notes: NoteSummary[]` prop to `NoteReader` and pass it from `VaultNotePage`.
- Render `NoteBreadcrumb` above `<h1>`, `NoteProperties` in header, clickable `#tag` badges, `<HoverPreview containerRef={proseRef} />`, and `<ImageLightbox />`.
- Apply `readableLineLength ? "max-w-3xl" : "max-w-none"` to `<article>`.
- Add click delegation on `proseRef` for:
  - `button.obsidian-inline-tag[data-tag]` → `openQuickSwitcherWithQuery("#" + tag)`.
  - `img[data-zoomable="true"]` → open `ImageLightbox`.
- In `useEffect` (when `html` changes), inject a `.obsidian-code-copy` button into every `<pre>` that is not a Mermaid block, copying `code.textContent` via `navigator.clipboard.writeText` with 2-second `"Copied"` state, and removing injected buttons on cleanup.

- [ ] **Step 3: Add Outline Scroll-spy in `RightSidebar` and wire `StatusBar` in `WorkspaceShell`**

- In `web/src/components/layout/workspace-shell.tsx`: add `id="workspace-main-scroll"` to `<main>` (both desktop and mobile branches) and render `<StatusBar backlinksCount={backlinks.length} wordCount={currentNote.wordCount} charCount={currentNote.charCount} />` at the bottom of the shell.
- In `web/src/components/layout/right-sidebar.tsx`: add `IntersectionObserver` watching all heading elements matching `headings.map(h => h.id)` inside `#workspace-main-scroll` (`rootMargin: "0px 0px -75% 0px"`), tracking `activeHeadingId` and highlighting the active Outline link.

- [ ] **Step 4: Run full test suite, linter, and production build**

Run:
```bash
cd web && npm test && npm run lint && npm run build
```
Expected: All Vitest tests PASS, ESLint exits 0, Next.js production build succeeds with 0 TypeScript or bundle errors.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/obsidian/hover-preview.tsx web/src/components/obsidian/note-reader.tsx web/src/components/obsidian/vault-page.tsx web/src/components/layout/right-sidebar.tsx web/src/components/layout/workspace-shell.tsx
git -c user.name="Antigravity" -c user.email="agent@local" commit -m "feat(ui): integrate HoverPreview, NoteReader enhancements, Outline scroll-spy, and StatusBar"
```
