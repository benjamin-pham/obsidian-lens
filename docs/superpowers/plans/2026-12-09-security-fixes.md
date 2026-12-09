# Security Fixes (Audit run-1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 10 confirmed findings (F1–F10) from security-audit run-1 and apply all hardening items from the spec, without breaking PPR or the existing Obsidian rendering behavior.

**Architecture:** Most fixes live in the pure domain layer (`src/lib/obsidian/`) and are test-driven in Node. Route handlers get cache and asset-policy changes. `vault-page.tsx` sends client-safe DTOs. `next.config.ts` gets a static header set. No new runtime dependencies.

**Tech Stack:** Next.js 16.5.1 (App Router, `cacheComponents`, `partialPrefetching`), React 19, TypeScript, unified/remark/rehype, rehype-sanitize, gray-matter 4.0.3, Vitest 4.

**Spec:** `docs/superpowers/specs/2026-12-09-security-fixes-design.md`. Audit evidence: `~/security-audit-skill/obsidian-web/run-1/` (`findings.json`, `FINDINGS-DETAIL.md`).

## Global Constraints

- Run every command from `web/`. The vault path is `path.resolve(process.cwd(), "../knowledge")`.
- **No git.** The repo has no `.git`, and the user said "không cần dùng git". Each task ends with a checkpoint (tick its boxes), not a commit.
- Do not modify, delete or move anything under `knowledge/`. The §8 risk lists come from a read-only scan.
- Do not remove the `<!-- BEGIN:nextjs-agent-* -->` blocks in `web/AGENTS.md`. Read `node_modules/next/dist/docs/` before touching `next.config.ts` or route APIs.
- DOM tests need `// @vitest-environment jsdom` on line 1.
- No new runtime dependencies. No dependency upgrades except same-major advisory fixes in Task 14.
- Keep PPR. Use a static CSP with no nonce (see spec §3.5).
- Error responses (4xx/5xx) from the API routes send `Cache-Control: no-store`. Asset-route failures are 404, never 403 (spec §4).
- Keep goldens stable. If a golden changes, explain the diff in the task note; do not regenerate it blindly.
- User-visible strings fixed by the spec:
  - `Ghi chú không khả dụng` (unresolved canvas file node)
  - `Embed limit reached` (embed budget)
  - `[vault] skipping note with invalid frontmatter: <relPath>`
- Baseline before Task 1: 42 test files, 279 tests passing.
- Preview rule (org CLAUDE.md): `next start` may run for at most 4 hours and must be stopped at the end of Task 15.

## Review Focus

1. **Valid frontmatter still renders.** Plain `---`, explicit `---yaml`, empty `---\n---`, and a file with no frontmatter must keep rendering. Only other language tokens are rejected. Pinned in Task 1.
2. **Heading and block-id parity.** `## Title ##`, `## Title ^abc`, `#NoSpace` (not a heading), tabs after `#`, and a trailing-space block id must parse exactly as before the regex change. Pinned in Task 5.
3. **Legitimate repeated embeds.** The same note embedded twice, which is not a cycle, must render twice through the memo, with no "embed limit" or cycle wrapper. Pinned in Task 6.
4. **Referenced assets with awkward names.** Spaces, NFD/NFC Vietnamese names, and nested folders must still be served when a published note references them. Pinned in Task 9.
5. **Third-party https iframes keep working.** A YouTube-style iframe keeps its `src`, and gets `sandbox` including `allow-scripts allow-same-origin` plus `referrerpolicy="no-referrer"`. Pinned in Task 3.

---

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `src/lib/obsidian/vault-text.ts` | modify | `parseFrontmatter` (adds `parseError`), `publicFrontmatter`, `stripObsidianComments` fix, `extractAssetRefs` |
| `src/lib/obsidian/vault-entry.ts` | modify | Skip notes on `parseError` or draft; links from stripped text; public frontmatter |
| `src/lib/obsidian/sanitize.ts` | modify | Iframe children, src validation, attribute forcing, clobber prefix |
| `src/app/globals.css` | modify | `.vault-content` utility |
| `src/components/obsidian/{note-reader,hover-preview,graph-node-preview,canvas-viewer}.tsx` | modify | Apply `.vault-content`; canvas placeholder copy |
| `src/components/obsidian/vault-page.tsx` | modify | `toClientNote`, `toClientCanvas`; use the render cache |
| `src/lib/obsidian/parser.ts` | modify | `parseAtxHeading`, `matchTrailingBlockId`, embed render context (nonce, budget, memo, single pass) |
| `src/lib/obsidian/search.ts`, `src/app/api/search/route.ts` | modify | Query and term bounds, count caps, stripped-text cache |
| `src/lib/obsidian/canvas.ts` | modify | Unresolved file nodes, gated group background |
| `src/lib/obsidian/published-assets.ts` | **create** | `collectPublishedAssets` |
| `src/lib/obsidian/types.ts`, `vault-assemble.ts` | modify | `VaultIndex.publishedAssets` |
| `src/app/api/assets/[...path]/route.ts` | modify | Factory handler, published-set check, realpath fail-closed, `O_NOFOLLOW` streaming |
| `src/lib/obsidian/render-cache.ts` | **create** | LRU of rendered notes and canvases per index snapshot |
| `src/lib/obsidian/vault-scan.ts`, `vault-service.ts` | modify | 5 MB cap, skip unreadable subtrees, rotating re-hash |
| `src/lib/obsidian/note-preview-cache.ts` | modify | 5-minute TTL |
| `src/app/api/notes/[...slug]/route.ts` | modify | Cache-Control, render cache |
| `next.config.ts` | modify | `headers()` with CSP and security headers |
| `package.json`, `package-lock.json`, `README.md` | modify | Move `shadcn` to dev, `audit:deps`, `npm ci` doc |

---

### Task 1: Frontmatter — reject non-YAML engines, hide malformed notes, strict draft, public frontmatter (F1, F9)

**Files:**
- Modify: `src/lib/obsidian/vault-text.ts:354-366` (`parseFrontmatter`), add `publicFrontmatter`
- Modify: `src/lib/obsidian/vault-entry.ts` (`parseNote`, about line 137)
- Test: `tests/lib/obsidian/vault-entry.test.ts` (new cases; update the case at `:91`), `tests/lib/obsidian/vault-assemble.test.ts:116`

**Interfaces:**
- Produces: `parseFrontmatter(rawFile: string): { data: Record<string, unknown>; content: string; parseError: boolean }`
- Produces: `publicFrontmatter(data: Record<string, unknown>): Record<string, unknown>`, which drops any key whose lowercase form is `draft` and any key starting with `_`.
- Produces: `parseNote` returns `null` when `parseError` is true, or when the note is a draft. A note is a draft when some key `k` has `k.toLowerCase() === "draft"` and its value is `true`, or is a string equal to `"true"` after trim and lowercase.

- [x] **Step 1: Write failing tests** in `vault-entry.test.ts`:
  - `"---js\n{draft:false, x: (()=>{globalThis.__pwn=1;return 1})()}\n---\nbody"`: `parseNote` returns `null` and `globalThis.__pwn` is `undefined`. Repeat for `---javascript`, `---coffee`, `---cson` and `---toml`.
  - `"---\ntitle: [unclosed\n---\nbody"` returns `null`, and `console.warn` is called once with `[vault] skipping note with invalid frontmatter: a.md`. A second parse of the same path does not warn again.
  - `Draft: true`, `DRAFT: "TRUE"` and `draft: " true "` each return `null`. `draft: false` and `draft: "no"` return a note.
  - A note with frontmatter `{ title: "T", draft: false, _secret: 1, Draft2: 1 }` has `frontmatter` keys `title` and `Draft2` only.
  - Review Focus 1: `"---\n---\nbody"`, `"---yaml\ntitle: A\n---\nb"`, and `"no frontmatter"` all return notes.
- [x] **Step 2: Run** `npx vitest run tests/lib/obsidian/vault-entry.test.ts`. Expected: the new cases FAIL. The js case currently sets `__pwn`.
- [x] **Step 3: Implement.** Before calling `matter`, read the opening fence line with `/^---([^\r\n]*)\r?\n/`. If its trimmed token is not empty and not `yaml`, return `{ data: {}, content: rawFile, parseError: true }`. As a second layer, also pass `engines` that throw for `js`, `javascript`, `coffee`, `coffeescript` and `cson`. A `catch` returns `parseError: true`. Track one-time warnings in a module-level `Set<string>` in `vault-entry.ts`. Build `frontmatter` from `normalizeFrontmatterRecord(publicFrontmatter(data))`.
- [x] **Step 4: Update existing tests.** The tests at `vault-entry.test.ts:91` and `vault-assemble.test.ts:116` currently expect a malformed-YAML note to be published with empty data. Change them to expect it to be skipped.
- [x] **Step 5: Run** `npx vitest run tests/lib/obsidian/`. Expected: PASS. If `vault-golden` changes, the only allowed differences are malformed or draft-variant notes disappearing.
- [x] **Step 6: Checkpoint.** Tick the boxes (no git).

### Task 2: Comment handling — fences inside closed comments, links from stripped text (F10, F8)

**Files:**
- Modify: `src/lib/obsidian/vault-text.ts:121` (`stripObsidianComments`)
- Modify: `src/lib/obsidian/vault-entry.ts` (`links: extractWikiLinksFromMarkdown(stripObsidianComments(content))`)
- Test: `tests/lib/obsidian/vault-text-fastpath.test.ts`, `tests/lib/obsidian/vault-entry.test.ts`

**Interfaces:**
- Consumes: Task 1's `parseNote`.
- Produces: `stripObsidianComments(raw: string): string`, with the same signature. A fence line inside a *closed* `%% … %%` comment no longer resets comment state.

- [x] **Step 1: Write failing tests:**
  - `stripObsidianComments("a\n%%\n```\nsecret\n%%\nb")` contains neither `secret` nor ` ``` `, and keeps `a` and `b`.
  - An unclosed `%%` followed by a fence keeps today's behavior. Pin the current output with an exact-string assertion.
  - In `vault-entry`: a note with `%% [[Hidden]] %%` and `[[Shown]]` has `links` targets `["Shown"]` only, so `Hidden` gets no backlink.
- [x] **Step 2: Run** both test files. Expected: the new cases FAIL.
- [x] **Step 3: Implement.** When a line opens `%%`, look ahead for a closing `%%` before end of input. While inside a comment that the lookahead proved closed, skip fence detection. Otherwise keep the current fence logic.
- [x] **Step 4: Run** `npx vitest run tests/lib/obsidian/`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 3: Sanitizer and iframe hardening, plus `.vault-content` containment (F2)

**Files:**
- Modify: `src/lib/obsidian/sanitize.ts` (`NOTE_SANITIZE_SCHEMA`, `isAllowedIframeSrc` at lines 91–97, `rehypeRestrictUrls`)
- Modify: `src/app/globals.css`, `src/components/obsidian/note-reader.tsx`, `hover-preview.tsx`, `graph-node-preview.tsx`, `canvas-viewer.tsx` (text-node container)
- Test: `tests/lib/obsidian/sanitize.test.ts`, plus one class assertion in `tests/components/obsidian/hover-preview.test.tsx`

**Interfaces:**
- Produces: `isAllowedIframeSrc(src: string): boolean`, exported (export it if it is not already).
- Produces: sanitized iframe attributes:
  - `allow="fullscreen; picture-in-picture"`
  - `referrerpolicy="no-referrer"`
  - `sandbox`: https src gets `allow-scripts allow-same-origin allow-popups allow-presentation`; same-origin (`/`-relative) src gets `allow-scripts allow-popups allow-presentation`
  - no child nodes
- Produces: the CSS class `vault-content`.

- [x] **Step 1: Write failing tests:**
  - F2 payload from `FINDINGS-DETAIL.md` (the MathML/iframe mXSS case). After `sanitizeRenderedHtml`, run the output through `parse5.parseFragment`. No `script` element and no `on*` attribute appear anywhere in the reparsed tree, and every `iframe` has zero child nodes.
  - `isAllowedIframeSrc` is false for `"/\\evil.com"`, `"//evil.com"`, `"/\tx"`, `"/x\u0000"`, `"https://a b"`, `"javascript:x"`. It is true for `"https://www.youtube.com/embed/x"` and `"/api/assets/a.pdf"`.
  - `<iframe src="https://www.youtube.com/embed/x" allow="camera; microphone" referrerpolicy="unsafe-url">` comes out with the forced `allow`, `referrerpolicy` and https `sandbox`. This is Review Focus 5.
  - `<a name="getElementById">` comes out as `name="user-content-getElementById"`. `<h2 id="x">` keeps `id="x"`.
  - In `hover-preview.test.tsx`, the rendered HTML container has class `vault-content`.
- [x] **Step 2: Run** `npx vitest run tests/lib/obsidian/sanitize.test.ts tests/components/obsidian/hover-preview.test.tsx`. Expected: FAIL.
- [x] **Step 3: Implement:**
  - In `rehypeRestrictUrls`, for every `iframe`, set `children = []`, then force `allow`, `referrerPolicy` and `sandbox`.
  - Add `sandbox` to the iframe attribute allow-list.
  - Set the schema to `clobber: ["name"]` and `clobberPrefix: "user-content-"`.
  - `isAllowedIframeSrc` rejects any backslash, any char `<= 0x20`, and `0x7f`. It accepts `https:` URLs, or a value starting with `/` whose second char is neither `/` nor `\`.
  - CSS: `.vault-content { contain: paint; isolation: isolate; }`. Add the class to the four containers.
- [x] **Step 4: Run** the full `npm test`. Expected: PASS. If `parser.test.ts` or the goldens assert iframe markup, update them for the forced attributes only.
- [x] **Step 5: Checkpoint.**

### Task 4: Client DTOs — keep raw sources out of the RSC payload (F3)

**Files:**
- Modify: `src/components/obsidian/vault-page.tsx` (lines 144–155 and 191–209)
- Test: `tests/app/(workspace)/notes/page.test.ts`. Follow its existing mocking of `getVaultIndex` and `connection`.

**Interfaces:**
- Produces: `toClientNote(note: ObsidianNote): ObsidianNote` (returns `{ ...note, rawContent: "" }`)
- Produces: `toClientCanvas(canvas: ObsidianCanvas): ObsidianCanvas` (returns `{ ...canvas, rawJson: "" }`)
- Both are exported from `vault-page.tsx`.

- [x] **Step 1: Write failing tests.** Use a fixture note whose body contains `%%LEAK-MARKER%%`, and a canvas with an unknown JSON field `"leak":"CANVAS-MARKER"`. Await `VaultNotePage({ noteSlug })` and walk the returned element tree recursively through `props` and `props.children`. `JSON.stringify` of every client-component props object contains neither marker. Also unit-test that the two helpers blank the field and keep every other key.
- [x] **Step 2: Run** `npx vitest run "tests/app/(workspace)/notes/page.test.ts"`. Expected: FAIL.
- [x] **Step 3: Implement.** Pass `toClientNote(note)` to `ActiveNoteSync` and `NoteReader`, and `toClientCanvas(canvas)` to `CanvasViewer`. Server-side parsing keeps the raw objects.
- [x] **Step 4: Check client usage.** Run `grep -rn "rawContent\|rawJson" src/components src/stores`. No client component may depend on these fields. Expected: matches only in `vault-page.tsx`.
- [x] **Step 5: Run** `npm test`. Expected: PASS.
- [x] **Step 6: Checkpoint.**

### Task 5: Linear heading and block-id parsing (F6, F7)

**Files:**
- Modify: `src/lib/obsidian/parser.ts`:
  - heading regex at `:149` and block-id strip at `:153` (in `extractHeadingSection`);
  - `extractBlockById`, about `:175` and `:201`;
  - `rehypeAttachBlockIds` at `:909–911`.
- Test: `tests/lib/obsidian/parser.test.ts`

**Interfaces:**
- Produces: `parseAtxHeading(line: string): { level: number; text: string } | null`. ATX semantics: 1–6 `#`, then a space or tab (or end of line); the text is trimmed; an optional closing `#` run preceded by whitespace is removed; a trailing ` ^blockid` is removed.
- Produces: `matchTrailingBlockId(text: string): { id: string; before: string } | null`. It applies `trimEnd()` and then `/\s\^([A-Za-z0-9-]+)$/`. `before` is the text before the match, with trailing whitespace trimmed.
- Both are exported for tests.

- [x] **Step 1: Write failing tests:**
  - Performance: `parseAtxHeading("#" + " ".repeat(65536) + "x")`, `extractHeadingSection("## a" + " ".repeat(65536) + "#\n", "a")`, and `matchTrailingBlockId("a" + " ".repeat(65536) + "^")` each finish in under 50 ms, measured with `performance.now()`.
  - Review Focus 2 parity table:
    - `"## Title ##"` → `{level:2,text:"Title"}`
    - `"## Title ^abc"` → text `"Title"`
    - `"#NoSpace"` → `null`
    - `"#\tTab"` → level 1, text `"Tab"`
    - `"####### seven"` → `null`
    - `matchTrailingBlockId("para ^id-1  ")` → `{id:"id-1", before:"para"}`
    - `matchTrailingBlockId("x^id")` → `null`
- [x] **Step 2: Run** `npx vitest run tests/lib/obsidian/parser.test.ts`. Expected: FAIL (missing exports; timing).
- [x] **Step 3: Implement.** Do a hand-written linear scan for `parseAtxHeading`. Replace the three regex sites with these helpers.
- [x] **Step 4: Run** `npm test`. Expected: PASS, with goldens unchanged.
- [x] **Step 5: Checkpoint.**

### Task 6: Embed expansion — random token, single pass, budget, memo (F4)

**Files:**
- Modify: `src/lib/obsidian/parser.ts`:
  - `preprocessEmbeds` (about `:594`), including the token loop;
  - `resolveEmbedReplacement`;
  - `parseNoteMarkdown` (about `:1112`), including its token replacement loop.
- Test: `tests/lib/obsidian/parser.test.ts`

**Interfaces:**
- Produces (internal): `interface EmbedRenderContext { tokenPrefix: string; embedsLeft: number; bytesLeft: number; memo: Map<string, Promise<ParsedNote>> }`
- `parseNoteMarkdown(raw, slug, index, options?: { depth?: number; visited?: Set<string>; ctx?: EmbedRenderContext })` keeps its public signature. A top-level call creates `ctx`, and recursive calls pass it down.
- Constants:
  - `MAX_EMBEDS_PER_RENDER = 100`
  - `MAX_EMBED_BYTES_PER_RENDER = 5 * 1024 * 1024`
  - `tokenPrefix = "OBSIDIANEMBED" + crypto.randomUUID().replaceAll("-", "")`
- Memo key: `` `${targetSlug}\u0000${ref}` ``, where `ref` is the `#heading` or `#^block` subpath or `""`.
- Limit markup: `<span class="embed-limit">Embed limit reached</span>`.

- [x] **Step 1: Write failing tests**, each using an in-memory index built with the helpers already in `parser.test.ts`:
  - Fan-out: note A embeds B 20 times, B embeds C 20 times, and C is 10 KB. `parseNoteMarkdown(A)` resolves in under 2 s. The output has exactly 100 resolved embeds (count a marker string from C) and contains `Embed limit reached`.
  - Token injection: a note whose text contains `OBSIDIANEMBEDTOKENITEM0END` and `OBSIDIANEMBED` renders that text literally, with no substituted embed.
  - Review Focus 3: a note that embeds `![[B]]` twice, where B is a leaf, renders B's content twice, and the output contains neither `embed-limit` nor the cycle wrapper.
  - Existing depth and cycle tests still pass, unchanged.
- [x] **Step 2: Run** `npx vitest run tests/lib/obsidian/parser.test.ts`. Expected: the new cases FAIL or time out.
- [x] **Step 3: Implement:**
  - Remove the `while (rawContent.includes(tokenPrefix))` loop and use `ctx.tokenPrefix`.
  - Before resolving each embed, decrement `embedsLeft`, and subtract the target's raw length from `bytesLeft`. Once either is exhausted, emit the limit markup instead of resolving.
  - Memoize the recursive `parseNoteMarkdown` promise in `ctx.memo`.
  - Replace the per-token loop with one `html.replace` using a combined regex: `<p>\s*(TOKEN)\s*</p>|(TOKEN)`, where `TOKEN` is `${prefix}ITEM(\d+)END`.
- [x] **Step 4: Run** `npm test`. Expected: PASS, with goldens unchanged.
- [x] **Step 5: Checkpoint.**

### Task 7: Search bounds and stripped-text cache (F5)

**Files:**
- Modify: `src/lib/obsidian/search.ts` (`parseSearchQuery`, `collectTermMatches`, `searchVault` at line 154)
- Modify: `src/app/api/search/route.ts:12`
- Test: `tests/lib/obsidian/search.test.ts`, `tests/app/api/search/route.test.ts`

**Interfaces:**
- Constants:
  - `MAX_QUERY_LENGTH = 256`, applied in both the route and `searchVault`
  - `MAX_TERMS = 16`, applied after case-insensitive dedupe
  - `MAX_COUNT_PER_TERM = 1000`
- `collectTermMatches` stores at most `MAX_MATCHES_PER_NOTE` positions. It stops counting a term at `MAX_COUNT_PER_TERM`.
- The stripped text is cached in a module `WeakMap<ObsidianNote, string>`.

- [x] **Step 1: Write failing tests:**
  - `parseSearchQuery("a ".repeat(100)).terms` has length 1.
  - 40 distinct terms are cut to 16.
  - For a note of `"a".repeat(200000)` with query `a`, `totalOccurrences` is at most 1000, the call finishes in under 100 ms, and at most 5 matches are stored.
  - The route with `q` of 10 000 chars returns 200, and the echoed `query` has length 256.
  - Calling `searchVault` twice calls `stripObsidianComments` once per note. Spy via `vi.mock("./vault")` or count with a wrapper.
- [x] **Step 2: Run** both files. Expected: FAIL.
- [x] **Step 3: Implement** per the Interfaces block.
- [x] **Step 4: Run.** Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 8: Canvas — unresolved file nodes and gated group backgrounds

**Files:**
- Modify: `src/lib/obsidian/canvas.ts:151-157` and `:180-182`
- Modify: `src/components/obsidian/canvas-viewer.tsx` (placeholder text)
- Test: `tests/lib/obsidian/canvas.test.ts`, `tests/components/obsidian/canvas-viewer.test.tsx`

**Interfaces:**
- `ResolvedCanvasNode.filePath` is set only when the file resolves to a published note or a known asset.
- `background` is set only when the resolved path is in `knownAssets`.
- The viewer shows `Ghi chú không khả dụng` for a `file` node that has no `noteSlug` and no `assetUrl`.

- [x] **Step 1: Write failing tests:**
  - A file node pointing at `secret/draft.md` (not in the index) has `filePath === undefined`, `html === undefined` and `noteSlug === undefined`.
  - A group with `background: "../../etc/passwd"` or `"missing.png"` has no `background`.
  - A group with a known asset keeps `background` as `/api/assets/...`.
  - The viewer renders `Ghi chú không khả dụng` for the unresolved node.
- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.** Move `base.filePath = filePath` into the resolved branches. Gate the background on `knownAssets.has(bgResolved)`.
- [x] **Step 4: Run** `npm test`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 9: Published-asset allow-list and hardened asset serving

**Files:**
- Create: `src/lib/obsidian/published-assets.ts`
- Modify: `src/lib/obsidian/vault-text.ts` (add `extractAssetRefs`), `src/lib/obsidian/types.ts:181` (`VaultIndex`), `src/lib/obsidian/vault-assemble.ts:413-448`
- Modify: `src/app/api/assets/[...path]/route.ts`
- Test: `tests/lib/obsidian/vault-assemble.test.ts`, `tests/app/api/assets/[...path]/route.test.ts`

**Interfaces:**
- Produces: `extractAssetRefs(markdown: string): string[]`. It returns the targets of `![[x]]` and `[[x]]` (before `|` and `#`), plus relative URLs from markdown links and images `[..](u)` / `![..](u)`. It excludes URLs with a scheme and `#`-only links. It runs on `stripObsidianComments` output.
- Produces: `collectPublishedAssets(index: Pick<VaultIndex, "notesBySlug" | "canvasesBySlug" | "assetsByName">): Set<string>`. It resolves refs with the existing `resolveAssetPath(target, slug, index)`. For canvases it uses file nodes and group backgrounds from the raw JSON. It keeps only values present in `assetsByName`. All values are NFC-normalized vault-relative paths.
- `VaultIndex.publishedAssets: Set<string>` is set at the end of `assembleVaultIndex`.
- Produces: `createAssetGetHandler(vaultDir?: string, getIndex?: () => Promise<VaultIndex>)`, with `export const GET = createAssetGetHandler()`.
- Route checks, in order:
  1. decode the segments;
  2. the NFC relative path must be in `publishedAssets`, otherwise 404;
  3. `resolveSafeAssetPath`;
  4. `realpath` must succeed (fail closed: any error is 404);
  5. extension and dot-segment checks run on the real path;
  6. reject names whose last char is `.` or a space, and names containing `:`;
  7. `fs.promises.open(real, O_RDONLY | O_NOFOLLOW)`, then `fstat` must be a regular file;
  8. stream with `handle.createReadStream()`.
- Every failure returns `404` with `Cache-Control: no-store`.

- [x] **Step 1: Write failing tests:**
  - Assembly: a note with `![[img one.png]]` and `![](sub/ảnh.png)` (NFD on disk) gives a `publishedAssets` set containing both NFC paths. An unreferenced `private.pdf` is absent. This is Review Focus 4.
  - Route, using a temp vault with `createAssetGetHandler(tmp, async () => index)`:
    - a referenced asset returns 200 with the right `Content-Type` and length;
    - an unreferenced asset returns 404 with `no-store`;
    - a symlink inside the vault pointing to a referenced file returns 404;
    - `a.png.` and `a:b.png` return 404;
    - a path that used to return 403 now returns 404.
- [x] **Step 2: Run** both files. Expected: FAIL.
- [x] **Step 3: Implement** per the Interfaces block. In `resolveSafeAssetPath`, the `catch` around `realpathSync(vaultRoot)` currently returns `true` (fail-open); change it to return `false`.
- [x] **Step 4: Run** `npm test`. Expected: PASS. Existing assets tests that expected 403 are updated to 404.
- [x] **Step 5: Checkpoint.**

### Task 10: File-size cap and render LRU

**Files:**
- Modify: `src/lib/obsidian/vault-scan.ts:80-95`
- Create: `src/lib/obsidian/render-cache.ts`
- Modify: `src/app/api/notes/[...slug]/route.ts:49-50`, `src/components/obsidian/vault-page.tsx` (both `parseNoteMarkdown` and `parseCanvasFile` calls)
- Test: `tests/lib/obsidian/vault-scan.test.ts`, new `tests/lib/obsidian/render-cache.test.ts`

**Interfaces:**
- `MAX_SOURCE_BYTES = 5 * 1024 * 1024`. `scanVaultFiles` omits `.md` and `.canvas` files whose `size` is larger than this, and warns once per path: `[vault] skipping oversized file: <relPath>`.
- Produces: `renderNote(index: VaultIndex, note: ObsidianNote): Promise<ParsedNote>`
- Produces: `renderCanvas(index: VaultIndex, canvas: ObsidianCanvas): Promise<ParsedCanvas>`
- Cache: `WeakMap<VaultIndex, Map<string, Promise<…>>>`, LRU with at most 200 entries per index, keyed by `note:<slug>` or `canvas:<slug>`. Each published snapshot is a new `VaultIndex` object, so object identity stands in for `index.version`. Verify this in `vault-service.ts` around line 287 before relying on it. If it is false, key on the service `version` instead.
- A rejected promise is evicted.

- [x] **Step 1: Write failing tests:**
  - A 5 MB + 1 byte `.md` file is not returned by `scanVaultFiles`, and a 10-byte file is.
  - `renderNote` called twice with the same index calls `parseNoteMarkdown` once (spy with `vi.spyOn` on the module export). With a new index object it is called again.
  - After 201 distinct slugs, the first slug is re-rendered.
- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement.** Swap the call sites over to `renderNote` and `renderCanvas`.
- [x] **Step 4: Run** `npm test`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 11: Refresh resilience and preview TTL

**Files:**
- Modify: `src/lib/obsidian/vault-scan.ts:64-71` (readdir `catch`)
- Modify: `src/lib/obsidian/vault-service.ts:495-520` (`maybeReconcile`)
- Modify: `src/lib/obsidian/note-preview-cache.ts`
- Test: `tests/lib/obsidian/vault-scan.test.ts`, `tests/lib/obsidian/vault-service.test.ts`, `tests/lib/obsidian/note-preview-cache.test.ts`

**Interfaces:**
- `scanVaultFiles` treats `EACCES` and `EPERM` on a subdirectory like `ENOENT`: it skips the subtree and warns once. On the root, it still throws. Because skipped files are missing from the scan, reconcile drops their cache entries.
- `REHASH_BATCH = 50`. When no watcher is active, each reconcile also adds the next 50 cached keys (in sorted order, cursor wraps around) to `changed`, so same-size, same-mtime edits are picked up.
- `PREVIEW_TTL_MS = 5 * 60 * 1000`. A cached preview older than the TTL is refetched.

- [x] **Step 1: Write failing tests:**
  - A subdirectory chmod'ed `000` (skip the test when running as root) is skipped, and its files are absent from the scan.
  - With the watcher disabled, after editing a file and restoring its `mtime` with `fs.utimes`, the content appears after enough reconcile ticks. Use the service's injectable `now` and `reconcileIntervalMs`.
  - With `vi.useFakeTimers()`, the preview cache refetches after 5 minutes and 1 ms, and does not refetch at 4 minutes 59 seconds.
- [x] **Step 2: Run.** Expected: FAIL.
- [x] **Step 3: Implement** per the Interfaces block. Store `{ data, fetchedAt }` in the preview cache.
- [x] **Step 4: Run** `npm test`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 12: Cache-Control policy

**Files:**
- Modify: `src/app/api/notes/[...slug]/route.ts`, `src/app/api/search/route.ts`, `src/app/api/assets/[...path]/route.ts`
- Test: the three route test files.

**Interfaces:**
- Notes 200: `public, max-age=30, stale-while-revalidate=30`
- Search 200: `public, max-age=15`
- Assets 200: unchanged (`public, max-age=60`)
- Every 4xx and 5xx response from these routes: `no-store`
- Development mode keeps `no-store`.

- [ ] **Step 1: Write failing tests** asserting each header above, including notes 404 and search 200 for an empty query.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Checkpoint.**

### Task 13: Static security headers and CSP

**Files:**
- Modify: `next.config.ts`. First read `node_modules/next/dist/docs/app/guides/content-security-policy.md` and the `headers` config doc.
- Test: create `tests/next-config.test.ts`.

**Interfaces:**
- `headers()` returns one rule for `source: "/:path*"` with these headers.

`Content-Security-Policy` (joined with `; `):
- `default-src 'self'`
- `script-src 'self' 'unsafe-inline'`, plus `'unsafe-eval'` when `NODE_ENV === "development"`
- `style-src 'self' 'unsafe-inline'`
- `img-src 'self' data: blob: https:`
- `media-src 'self' https:`
- `frame-src 'self' https:`
- `font-src 'self' data:`
- `connect-src 'self'`, plus `ws:` in development
- `worker-src 'self' blob:`
- `object-src 'none'`
- `base-uri 'self'`
- `form-action 'self'`
- `frame-ancestors 'none'`

Other headers:
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`

The asset route's SVG-specific CSP stays. A response-level header overrides the config header for that path; verify this in Task 15 with `curl -I`.

- [x] **Step 1: Write a failing test.** Import the config, `await config.headers()`, and assert the exact CSP string in production mode, plus the presence of `'unsafe-eval'` and `ws:` when `NODE_ENV` is stubbed to development with `vi.stubEnv`.
- [x] **Step 2: Run** `npx vitest run tests/next-config.test.ts`. Expected: FAIL.
- [x] **Step 3: Implement.** Keep `cacheComponents` and `partialPrefetching` unchanged.
- [x] **Step 4: Run** `npm test && npx tsc --noEmit`. Expected: PASS.
- [x] **Step 5: Checkpoint.**

### Task 14: Dependencies and docs

**Files:**
- Modify: `package.json` (move `shadcn` from `dependencies` to `devDependencies`; add the script `"audit:deps": "npm audit --package-lock-only --omit=dev"`), `package-lock.json`, `README.md`

- [x] **Step 1: Snapshot the lockfile.** Run `cp package-lock.json "$SCRATCH/package-lock.before.json"`, where `$SCRATCH` is the session scratchpad.
- [x] **Step 2: Move `shadcn`.** Edit `package.json`, then run `npm install --package-lock-only --ignore-scripts`. If it needs network and fails, or if `diff` shows any version change beyond the `dev` flags, restore the snapshot and record that in the checkpoint.
- [x] **Step 3: Run** `npm run audit:deps`. For each advisory, apply only same-major fixes. Record any remaining advisories in the task note. If the command fails offline, record that.
- [x] **Step 4: Update the README.** Add a short "Install & dependency audit" section: use `npm ci` (not `npm install`) for reproducible installs, and run `npm run audit:deps` before releases.
- [x] **Step 5: Run** `npm test && npm run build`. Expected: PASS.
- [x] **Step 6: Checkpoint.**

### Task 15: Final verification

- [x] **Step 1: Run the static checks.** Run `npm test && npm run lint && npx tsc --noEmit`. Expected: all pass, with the test count at least the baseline (279) plus the new tests.
- [x] **Step 2: Build.** Run `npm run build`. Expected: success, and PPR is still reported for the workspace routes.
- [x] **Step 3: Start a preview.** Run `timeout 4h npx next start -p 3100 &`. This satisfies the 4-hour rule; no Docker and no route are needed.
- [x] **Step 4: Check headers.**
  - `curl -sI localhost:3100/` shows the CSP and the four other headers.
  - `curl -sI localhost:3100/api/notes/<existing>` shows `max-age=30`.
  - `curl -sI localhost:3100/api/notes/nope` gives 404 with `no-store`.
  - `curl -sI localhost:3100/api/assets/<unreferenced>` gives 404.
  - For an SVG asset, the asset-specific `Content-Security-Policy` wins.
- [ ] **Step 5: Run headless checks**, if `npx playwright --version` works offline. Load `/`, one note with a Mermaid block, one with KaTeX, one canvas, and the graph view. Assert there are zero CSP violation console messages and that the page renders. If Playwright is unavailable, record that and do a manual browser check instead.
- [x] **Step 6: Re-run the audit harnesses.** Copy the reproduction tests from `~/security-audit-skill/obsidian-web/run-1/agents/*/scratch/tests/` into scratch and run them against the fixed code. Expected: every F1–F10 reproduction now fails to reproduce.
- [x] **Step 7: Produce the risk lists** for spec §8 with a read-only script over `../knowledge`:
  - notes now hidden because of invalid or non-YAML frontmatter;
  - assets in `assetsByName` but not in `publishedAssets`.
  Report both to the user. Do not modify the vault.
- [x] **Step 8: Stop the preview.** Kill the `next start` process and confirm with `curl` that the port is closed.
- [ ] **Step 9: Checkpoint.** Summarize the results per finding for the user (in Vietnamese).
