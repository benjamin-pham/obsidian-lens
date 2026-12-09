# Security Fixes from Audit Run 1 — Design

**Date:** 2026-12-09
**Status:** Draft for review
**Source:** Security audit `obsidian-web-run-1` (`~/security-audit-skill/obsidian-web/run-1/`): `findings.json` (10 confirmed findings), `REPORT.md` §6 hardening notes, `NEEDS-VALIDATION.md`.

## 1. Problem Statement

The read-only viewer has no authentication. Its real boundary is between what a vault contributor writes into `knowledge/` and two things: what anonymous readers receive, and what the shared Node.js server process does. The audit confirmed 10 findings that cross this boundary:

| # | Severity | Fingerprint (short) | Effect |
|---|---|---|---|
| F1 | medium | `vault-text.ts:parseFrontmatter:gray-matter-javascript-engine-eval` | `---js` frontmatter is `eval`'d in the server process |
| F2 | medium | `sanitize.ts:NOTE_SANITIZE_SCHEMA:mathml-iframe-rawtext-mxss` | `<math><iframe>&lt;img onerror&gt;</iframe></math>` re-parses as live markup (stored XSS) |
| F3 | medium | `vault-page.tsx:VaultNotePage:full-raw-object-client-props` | `rawContent`/`rawJson` (with `%%comments%%`) shipped in RSC payload |
| F4 | medium | `parser.ts:parseNoteMarkdown:embed-placeholder-token-reexpansion` | 304-byte vault → 5 MB HTML / ~3 s per request; OOM at 12 embeds |
| F5 | medium | `search.ts:searchVault:unbounded-term-occurrence-collection` | 1.6 KB query → ~1.1 s, +58 MB heap |
| F6 | low | `parser.block-id-suffix-regex:quadratic-whitespace-backtracking` | 16 KB whitespace run → ~0.6–0.8 s per render |
| F7 | low | `parser.extractHeadingSection:heading-regex-polynomial-backtracking` | 1 KB heading line → ~0.6 s per canvas view |
| F8 | low | `vault-text.ts:extractWikiLinksFromMarkdown:unstripped-comment-backlinks` | Comment-only links and comment text appear in backlinks/graph |
| F9 | low | `vault-text.ts:parseFrontmatter:draft-fail-open-on-yaml-error` | `draft: true` note with a YAML error is published |
| F10 | info | `vault-text.ts:stripObsidianComments:fence-terminates-closed-comment` | Code fence inside a closed `%%` comment ends stripping early |

The audit also produced hardening notes (no demonstrated boundary violation). The user chose to fix all of them in this effort, except where §2 Non-Goals states otherwise.

## 2. Goals & Non-Goals

### Goals
- Fix F1–F10 at the last trusted decision point, each with a regression test that fails before the fix and passes after.
- Apply every hardening note listed in §3.6 and the coverage additions agreed in review: reject any frontmatter language token, per-render memoization, a dependency-audit script.
- Keep `cacheComponents` / Partial Prerendering enabled.
- Keep current rendering features working: callouts, embeds, block refs, heading refs, KaTeX, Shiki, Mermaid, canvas, WebGL graph, hover/graph previews, properties pane, search.

### Non-Goals
- Nonce-based CSP. It is incompatible with PPR (see `web/node_modules/next/dist/docs/app/guides/content-security-policy.md`). A static CSP is used instead, so inline-handler XSS is prevented by the sanitizer, not by CSP.
- Clearing persisted workspace state (`knowledge-workspace` localStorage) on logout. The app has no authentication, so there is no logout or account switch. Revisit if authentication is added.
- Deployment-side controls (§7), which cannot be enforced from source.
- Major-version dependency upgrades.
- Any change to `knowledge/` content.

## 3. Design

All paths are relative to `web/`.

### 3.1 Code execution and script injection

**F1 + hardening h1: frontmatter language token (`src/lib/obsidian/vault-text.ts`).**
- Before calling `gray-matter`, read the opening delimiter line. If it is `---` followed by any non-whitespace language token other than `yaml` (case-insensitive), treat the file as a frontmatter parse error (§3.2, F9). This covers `---js`, `--- JavaScript`, `---coffee` and any engine registered later.
- As defence in depth, call `matter(rawFile, { engines: { js: throwing, javascript: throwing, coffee: throwing, coffeescript: throwing, cson: throwing } })`. Each throwing engine raises an error that is caught as a parse error. gray-matter looks up both the exact name and the lowercase alias, so overriding the lowercase names covers every spelling.
- Result: no frontmatter content is ever evaluated, and such notes are hidden like any other malformed-frontmatter note.

**F2: iframe fallback content (`src/lib/obsidian/sanitize.ts`).**
- In `rehypeRestrictUrls`, set `children = []` on every `iframe` element after sanitization. Iframe fallback content is never displayed by browsers, and inside MathML it re-parses as markup.

**Hardening h2: iframe policy (`sanitize.ts`).**
- `isAllowedIframeSrc`: reject values with a backslash, an ASCII control character, or whitespace anywhere after trimming. A value starting with `/` is allowed only when its second character is not `/` or `\`.
- `allow` attribute: drop the author-supplied value. Set it to the fixed string `fullscreen; picture-in-picture`.
- `sandbox` attribute (added to the schema and set by the plugin, never taken from content):
  - https cross-origin src: `allow-scripts allow-same-origin allow-popups allow-presentation`
  - same-origin (`/…`) src: `allow-scripts allow-popups allow-presentation` (no `allow-same-origin`, so the frame cannot script the viewer)
- `referrerPolicy`: force `no-referrer`.

**Hardening h2: DOM clobbering (`sanitize.ts`).**
- Set `clobber: ["name"]` and `clobberPrefix: "user-content-"`. `id` stays unprefixed so `#heading` and `#^block` anchors, the outline and block-ref scrolling keep working.

**Hardening h2: style-attribute overlays (CSS).**
- Add a `.vault-content` utility in `src/app/globals.css`: `contain: paint; isolation: isolate;`.
- Apply it to the container that receives sanitized HTML in `note-reader.tsx`, `hover-preview.tsx`, `graph-node-preview.tsx` and the canvas text-node renderer in `canvas-viewer.tsx`.
- `contain: paint` makes the container the containing block for `position: fixed` descendants and clips them, so note HTML cannot draw over app chrome.
- Inline `style` stays allowed, because Obsidian notes rely on it.

### 3.2 Unpublished-content disclosure

**F3: client-safe DTOs (`src/components/obsidian/vault-page.tsx`).**
- Add `toClientNote(note): ObsidianNote` returning `{ ...note, rawContent: "" }` and `toClientCanvas(canvas): ObsidianCanvas` returning `{ ...canvas, rawJson: "" }`.
- Use them for every prop passed to a `"use client"` component: `NoteReader`, `ActiveNoteSync`, `CanvasViewer`, and any other component found during implementation.
- The existing canvas descriptor at `vault-page.tsx:102` already blanks `rawContent`; it is kept.
- Regression test: serialize the props through `react-server-dom-webpack` (as the verifier did) and assert there are no `%%` comment tokens.

**F8: links from comment-stripped text (`src/lib/obsidian/vault-text.ts`, `vault-entry.ts`).**
- `extractWikiLinksFromMarkdown` runs on `stripObsidianComments(rawContent)`. Link existence, outgoing links, backlinks, graph edges and backlink excerpt `lineText` therefore exclude comment content.
- Tests cover: a link inside an inline comment, a link beside an inline comment on the same line, and a link in a multi-line comment.

**F10: comments containing fences (`vault-text.ts:stripObsidianComments`).**
- When a multi-line `%%` comment opens, look ahead once to check whether a closing `%%` exists later in the document, outside the rest of the opening line.
- If it is closed, fence lines inside it are comment text and do not reset comment state.
- Only a truly unclosed comment keeps the current "fence ends unclosed comment" behaviour.
- Total cost stays O(n): the lookahead index is computed once per comment open, and the search resumes from the open position.

**F9 + hardening h4/h8: draft and malformed frontmatter (`vault-text.ts`, `vault-entry.ts`).**
- `parseFrontmatter` returns `{ data, content, parseError: boolean }`.
- `parseNote` returns `null` when `parseError` is true, so every note with unparseable frontmatter (including F1 language tokens) is excluded from the index. A note with **no** frontmatter block is unaffected.
- Emit `console.warn("[vault] skipping note with invalid frontmatter: <relPath>")` once per path per process. Track warned paths in a module-level `Set`; delete the entry when the file later parses successfully.
- Draft detection: a note is draft when any frontmatter key equal to `draft` case-insensitively has the value `true` or a string that equals `"true"` after trimming and lowercasing.
- Update the two tests that pin the old behaviour (`tests/lib/obsidian/vault-entry.test.ts:91`, `tests/lib/obsidian/vault-assemble.test.ts:116`) to expect exclusion.

**Hardening h4: private frontmatter keys (`src/app/api/notes/[...slug]/route.ts` and the client properties path).**
- Remove `draft` (any case) and every key starting with `_` from the frontmatter object returned by `/api/notes` and from the frontmatter passed to `NoteProperties` / client DTOs.
- Filter centrally with a `publicFrontmatter(data)` helper in `vault-text.ts`.
- Other custom properties remain visible, matching Obsidian's Properties pane.

**Hardening h4/h8: canvas file nodes (`src/lib/obsidian/canvas.ts`).**
- A file node that does not resolve to an indexed note or asset returns no `filePath`. The viewer shows the placeholder label `Ghi chú không khả dụng` (wording subject to BA review), so names of draft or missing notes are not exposed.

**Hardening h3: canvas group background (`canvas.ts:180-182`).**
- Emit a background URL only when the value resolves through `knownAssets`, as file nodes already do. Otherwise omit it.

**Hardening h5: attachment publication (`src/app/api/assets/[...path]/route.ts`, `src/lib/obsidian/vault-assemble.ts`, `types.ts`).**
- During assembly, compute `publishedAssets: Set<string>` (vault-relative asset paths). It contains every asset referenced by an indexed (published) note — via `![[…]]` embeds, `[[…]]` links to assets, and Markdown image/link syntax resolving to a vault asset — and every asset referenced by an indexed canvas (file nodes, group backgrounds).
- Store the set on `VaultIndex`. Rebuild it on each assembly; reuse it only when the inputs are unchanged, following the existing reuse rules.
- The assets route returns 404 (`Cache-Control: no-store`) for any path not in `publishedAssets`.

**Hardening h5: asset file safety (`route.ts`).**
- `passesSymlinkEscapeCheck` returns `false` when `realpath(vaultRoot)` throws (fail closed).
- Reject the request if any path component is a symlink: `lstat` each component from the vault root, or compare `realpath(target)` with the lexical path.
- Apply the `BLOCKED_SOURCE_EXTENSIONS` and dot-segment checks to the resolved real path as well as the requested path.
- Reject names whose last component ends with `.` or a space, or that contain `:` (NTFS alternate names and streams).
- Open with `fs.open(path, O_RDONLY | O_NOFOLLOW)`, `fstat` the handle, require a regular file, and stream from the handle. Do not stat by path and then open by path (TOCTOU).

### 3.3 Availability

**F4 + hardening h6: embed substitution (`src/lib/obsidian/parser.ts`).**
- The token prefix is `OBSIDIANEMBED${crypto.randomUUID().replaceAll("-", "")}`, generated once per top-level `parseNoteMarkdown` call. This removes the `while (rawContent.includes(prefix))` loop and its O(k·n) cost.
- Replace placeholders in a single pass with one combined regex alternation (block form `<p>\s*TOKEN\s*</p>` first, then inline form). The replacement callback returns child HTML that is never rescanned.
- Per top-level render budget, carried through embed recursion via options: at most **100 embeds** and **5 MB** of HTML. Once either limit is reached, each further embed renders a small notice (`<span class="embed-limit">Embed limit reached</span>`) instead of the child.

**Per-render memoization (hardening h10/h11, review addition).**
- Within one top-level render (note or canvas), memoize embed slices and child renders by `(slug, subpath/ref)`. Repeated identical `![[note#^id]]` embeds, or canvas nodes pointing at the same note and subpath, are computed once.

**F6 + F7: linear heading and block-id parsing (`parser.ts`).**
- `parseAtxHeading(line)`:
  - match `^#{1,6}[ \t]+` once;
  - `trimEnd()` the rest;
  - strip a trailing run of `#` only when whitespace precedes it;
  - return `{ level, text }` or `null`.
  It replaces the regex at `parser.ts:149` and the heading-suffix regex at `:153`.
- `matchTrailingBlockId(text)`:
  - `trimEnd()`;
  - match `/\s\^([A-Za-z0-9-]+)$/` (single whitespace character, anchored at the end);
  - return `{ id, stripped }`.
  It replaces `blockIdRe` (`:911`) in `rehypeAttachBlockIds` and `suffixRe` (`:175`, `:201`) in `extractBlockById`.
- Tests assert identical results to the old regexes on the existing parser fixtures (golden tests stay green). Tests also assert that 64 KB pathological inputs finish in under 50 ms.

**F5 + hardening h6: search bounds (`src/lib/obsidian/search.ts`, `src/app/api/search/route.ts`).**
- Truncate the query to **256** characters before parsing.
- De-duplicate terms case-insensitively and keep at most **16** terms.
- `collectTermMatches`: for each term, stop collecting positions after `MAX_MATCHES_PER_NOTE`. Count occurrences up to a cap of 1000 per term; `matchCount` is capped, and ranking only needs relative order.
- Comment-stripped searchable text is cached in a `WeakMap<ObsidianNote, string>`, so it is computed once per note object rather than once per request.

**Hardening h11: size cap and render cache.**
- `vault-scan.ts`: a `.md` or `.canvas` file larger than **5 MB** is not read. It is treated as absent, with a one-time `console.warn` naming the path. Assets are not size-capped (they are streamed).
- Add a process-level LRU (max 200 entries) for rendered note HTML and for `parseCanvasFile` output, keyed by `(index.version, slug)`. A new index version naturally misses, so stale entries are never served; the LRU bounds memory.
- Used by `/api/notes`, `vault-page.tsx` and canvas rendering.

### 3.4 Lifecycle and caching

**Hardening h9/h7: Cache-Control.**

| Response | Header |
|---|---|
| `/api/notes` 200 | `public, max-age=30, stale-while-revalidate=30` |
| `/api/search` 200 | `public, max-age=15` |
| `/api/assets` 200 | unchanged |
| any 4xx/5xx from the three API routes | `no-store` |

**Hardening h9: refresh fault tolerance (`src/lib/obsidian/vault-service.ts`, `vault-scan.ts`).**
- During a full rescan, an `EACCES`/`EPERM` (or other non-`ENOENT`) error on a subdirectory skips that subtree. Every cached entry under that subtree is removed, and the round completes and publishes. Previously the whole round failed and the previous snapshot kept serving indefinitely.
- Emit `console.warn` once per subtree per process.

**Hardening h9: reconcile without a watcher.**
- When `fs.watch` is unavailable or has failed, each reconcile round also re-reads and re-hashes up to **50** files in rotating order. A same-size edit with preserved mtime is therefore detected within `ceil(fileCount / 50)` rounds.

**Hardening h9: client preview cache (`src/lib/obsidian/note-preview-cache.ts`).**
- Entries expire after **5 minutes**. An expired entry is treated as a miss.

### 3.5 Headers and dependencies

**Hardening h7: security headers (`next.config.ts` `headers()`, source `/:path*`).**
- `Content-Security-Policy`:
  ```
  default-src 'self';
  script-src 'self' 'unsafe-inline'[ 'unsafe-eval' in development];
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https:;
  media-src 'self' https:;
  frame-src 'self' https:;
  font-src 'self' data:;
  connect-src 'self'[ ws: in development];
  worker-src 'self' blob:;
  object-src 'none';
  base-uri 'self';
  form-action 'self';
  frame-ancestors 'none';
  ```
  Final directives are confirmed during implementation against Mermaid, KaTeX, Shiki and PixiJS (WebGL graph) on a preview build. Any directive that has to be loosened is recorded in the plan with its reason.
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`. It is only effective once the app is served over HTTPS (§7).

**Hardening h7: dependencies (`package.json`).**
- Move `shadcn` from `dependencies` to `devDependencies`. Update `package-lock.json` with `npm install --package-lock-only`. If that needs network access that is unavailable, or changes resolved versions, revert and report instead.
- Add the script `"audit:deps": "npm audit --package-lock-only --omit=dev"`.
- Run it once and fix any advisory resolvable by a same-major upgrade. Report advisories that need a major upgrade.
- Document in `README.md` that installs use `npm ci` and that `npm run audit:deps` should run before release. The repository has no CI configuration; if CI is added, wire the script there.

### 3.6 Hardening coverage map

| Hardening note | Section |
|---|---|
| h1 reject non-YAML frontmatter token | 3.1 |
| h2 clobber, style overlay, iframe src `/\`, iframe `allow` | 3.1 |
| h3 canvas group background | 3.2 |
| h3 localStorage on logout | Non-goal (no auth) |
| h4 private frontmatter keys, quoted/capitalized draft, canvas draft path | 3.2 |
| h5 attachment publication, symlink, TOCTOU, NTFS names, realpath fail-open | 3.2 |
| h6 embed N² budget, token-prefix loop, per-request comment stripping | 3.3 |
| h7 404 no-store, CSP/headers, shadcn, npm audit | 3.4, 3.5 |
| h8 canvas raw filePath, strict-boolean draft | 3.2 |
| h9 shared-cache TTL, preview LRU TTL, mtime+size reconcile, rescan fail-open | 3.4 |
| h10/h11 canvas memo/dedupe, embed memo, size cap, render cache | 3.3 |

## 4. Error Handling
- Malformed or executable frontmatter, oversized files and unreadable subtrees are skipped with a one-time `console.warn`. They never crash indexing and never publish content.
- Embed-budget overflow degrades to a visible notice, not an error response.
- Asset requests that fail any safety or publication check return 404 with `no-store`. They do not return 403, so the response does not reveal whether a file exists.
- Search input over the limits is silently truncated. The response echoes the `query` already truncated to 256 characters (as the plan decided).

## 5. Testing
- **Regression tests first (TDD):** one failing test per finding F1–F10, reproducing the audit's bounded fixture, plus a test for each hardening behaviour in §3. Tests live under `tests/` mirroring `src/`; DOM tests use `// @vitest-environment jsdom`.
- **F2:** re-parse sanitized output with parse5/jsdom and assert zero `on*` attributes for the MathML, SVG and plain-iframe payload variants.
- **F3:** serialize client props through the React Flight server renderer and assert no comment tokens.
- **Availability (F4–F7):** assert linear behaviour with small growth points: output size and copy count bounded for F4, and time under 50 ms at 64 KB for F6/F7. No saturation tests.
- **Full suite:** `npm test`, `npm run lint`, `npx tsc --noEmit`. Golden fixtures must stay unchanged unless a change is a deliberate consequence of this spec (for example, a malformed-frontmatter fixture now excluded); each such change is listed in the plan. Never regenerate goldens with `UPDATE_GOLDEN=1` blindly.
- **Build and preview:**
  - Run `npm run build`, then a short-lived `next start` preview inside the workspace, following the 4-hour preview rule. Stop it and remove the route when done.
  - Check response headers with `curl -I`.
  - With headless Playwright, if available locally:
    - (a) open a note containing the F2 payload and confirm no handler runs;
    - (b) confirm notes, canvas, WebGL graph, Mermaid, KaTeX and hover preview render with zero CSP violations in the console.
  - If Playwright is unavailable, report that browser verification was not done.
- **Audit re-check:** re-run each verifier's reproduction harness from `~/security-audit-skill/obsidian-web/run-1/agents/*/scratch/tests/` in the sandbox against the fixed code and record the results.

## 6. Affected Files (expected)

| Area | Files |
|---|---|
| Domain logic | `src/lib/obsidian/vault-text.ts`, `vault-entry.ts`, `vault-assemble.ts`, `vault-scan.ts`, `vault-service.ts`, `parser.ts`, `sanitize.ts`, `search.ts`, `canvas.ts`, `note-preview-cache.ts`, `types.ts` |
| Routes | `src/app/api/notes/[...slug]/route.ts`, `src/app/api/search/route.ts`, `src/app/api/assets/[...path]/route.ts` |
| Components | `src/components/obsidian/vault-page.tsx`, `note-reader.tsx`, `hover-preview.tsx`, `graph-node-preview.tsx`, `canvas-viewer.tsx`, properties component |
| Config and docs | `next.config.ts`, `src/app/globals.css`, `package.json`, `package-lock.json`, `README.md` |
| Tests | new and updated files under `tests/lib/obsidian/`, `tests/app/api/`, `tests/components/obsidian/` |

## 7. Deployment Follow-ups (cannot be fixed in source)
- Enforce HTTP→HTTPS redirection at the reverse proxy. HSTS only takes effect over HTTPS.
- Confirm that any CDN or proxy in front of `/api/notes` and `/api/search` honours the new `Cache-Control` values and does not override them.
- Set an upstream request timeout as a backstop for CPU-heavy renders.

## 8. Risks
- **Hiding all malformed-frontmatter notes** may remove notes that render today. Mitigation: the one-time warning names each skipped path. Implementation runs a scan of `knowledge/` (read-only) and lists affected notes in the hand-off report.
- **Referenced-only attachments** may break URLs shared directly for files no published note references. Mitigation: the hand-off report lists any vault assets that become unreachable.
- **Static CSP** may block an unanticipated resource (font CDN, blob worker). Mitigation: preview check with console CSP-violation capture before hand-off.
- **Iframe `sandbox`** may break embeds that need more capabilities (for example forms or downloads). Mitigation: the plan documents the chosen sandbox tokens; extending the list is a one-line change.
