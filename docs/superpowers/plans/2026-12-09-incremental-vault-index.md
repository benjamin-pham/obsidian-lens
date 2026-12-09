# Incremental Vault Index Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the per-request full rebuild of the vault index with a process-wide, incrementally updated, immutable snapshot that reflects live edits to `knowledge/` within seconds at 20,000-note scale.

**Architecture:** Split `vault.ts` into pure units:
- text helpers
- entry parser
- O(1) link resolver
- linear assembler
- on-demand unlinked mentions

On top of them, a server-only `VaultIndexService` caches entries by `(path, mtimeMs, size)`. It refreshes through `fs.watch`, with `stat` reconciliation as a fallback, and swaps immutable snapshots. `buildVaultIndex(dir)` remains as the uncached full build used by tests and `generateStaticParams`.

**Tech Stack:** TypeScript, Node 22 (`fs.watch` recursive on Linux), Next.js 16.5 (`cacheComponents`), Vitest 4, gray-matter.

**Spec:** `docs/superpowers/specs/2026-12-09-incremental-vault-index-design.md`

## Global Constraints

- Run every command from `web/`. Vault default root: `path.resolve(process.cwd(), "../knowledge")`.
- No new runtime dependencies.
- Pure modules (`vault-text`, `vault-entry`, `link-resolver`, `vault-assemble`, `unlinked-mentions`) must not import `node:fs`.
- Public signatures stay unchanged:
  - `resolveWikiLink(target, index)`
  - `getUnlinkedMentionsForSlug(index, slug)`
  - `getNoteBySlug`, `getCanvasBySlug`, `resolveCanvasLink`, `getBacklinksForSlug`, `getOutgoingLinksForSlug`
  - `buildVaultIndex(dir?)`
- Remove `unlinkedMentionsBySlug` from `VaultIndex`. Delete it from the hand-built test indexes in `parser.test.ts`, `sanitize.test.ts`, `canvas.test.ts` and `search.test.ts`.
- Link resolution priority is exactly today's 6 steps. Ties are broken by notes sorted with `a.slug.localeCompare(b.slug)`.
- Unlinked mentions:
  - Terms are the title and aliases, trimmed, length ≥ 3, sorted by length descending.
  - At most 3 mentions per (target, source) pair.
  - Regex: `(^|[^\p{L}\p{N}_])(term)(?=$|[^\p{L}\p{N}_])` with flags `iu`.
  - Output is ordered by source slug.
- Performance targets on 20,000 notes:
  - warm `getVaultIndex()` < 50 ms p95
  - single-file edit until the new snapshot is ready < 2 s (practical ≤ 500 ms)
  - first mentions query for one note < 200 ms
- Service tunables:
  - `reconcileIntervalMs = 5000`
  - watcher debounce `100` ms
  - read concurrency `32`
  - watcher re-create backoff 1 s, 2 s, 4 s … capped at 30 s
- Snapshots are never mutated after they are published. Public records are created with `Object.create(null)`.
- Bad file (unreadable or malformed YAML): skip it and `console.warn` once per `relPath + mtimeMs`.
- Slug collision: the file whose path sorts first (by `compareVaultPaths`) wins, with a warning.
- This directory is **not a git repository**. Skip "Commit" steps unless `git rev-parse` succeeds.

## Review Focus

1. **Editor atomic saves** (write `note.md.tmp`, then rename it over `note.md`; or swap files like `.note.md.swp`). Expected: the final snapshot shows the new content once, with no leftover temporary asset. Test: Task 6 "atomic save via rename".
2. **Folder rename or delete with many notes inside.** `fs.watch` reports only the folder path. Expected: every note under the old path disappears and every note under the new path appears. Test: Task 6 "folder rename".
3. **NFD file names** (macOS-synced Vietnamese names). Entries must be keyed by the on-disk relative path, while slugs and `filePath` stay NFC as today. Expected: editing such a file updates it in place, without duplicating it or leaving a stale copy. Test: Task 6 "NFD filename edit".
4. **Content change without an mtime or size change** (two same-size writes within one mtime tick, or a tool that restores mtime). Expected: a path reported by the watcher is always re-read, and only reconciliation relies on `stat` equality. Test: Task 7 "same-size same-mtime edit via watcher".
5. **Mass change** (for example a `git checkout` that touches hundreds of files) while requests keep arriving. Expected: no request ever sees a half-built snapshot, and the final snapshot equals a fresh `buildVaultIndex`. Test: Task 6 "bulk change converges".

---

### Task 1: Golden fixture and regression test

Lock in today's behaviour before any refactor.

**Files:**
- Create: `web/tests/lib/obsidian/fixtures/rich-vault.ts`
- Create: `web/tests/lib/obsidian/vault-golden.test.ts`
- Create (generated): `web/tests/lib/obsidian/__golden__/rich-vault.json`

**Interfaces:**
- Produces:
  - `writeRichVault(root: string): void` writes the fixture tree.
  - `snapshotForGolden(index: VaultIndex): unknown` returns `JSON.parse(JSON.stringify({ ...indexWithoutMentions, mentions }))`, where `mentions` maps each note slug to `getUnlinkedMentionsForSlug(index, slug)`.

- [ ] **Step 1: Write the fixture.** It must cover all of the following:
  - aliases, including Vietnamese aliases with diacritics
  - a subfolder `index.md`
  - an NFD-named file
  - a `draft: true` note
  - two notes sharing a basename in different folders
  - links by path suffix
  - `[[x.md]]`, `[[x#Heading]]` and `[[#Heading]]`
  - an unresolved link
  - nested tags, both in frontmatter and inline
  - links and mentions inside a code fence and inside inline code
  - a `%%comment%%`
  - a `.canvas` file and a `.png` asset (in a subfolder, and at the root with the same basename)
  - a title that is mentioned unlinked more than 3 times in one note
  - a term with length < 3
  - a multi-word alias mentioned in another note
- [ ] **Step 2: Write `vault-golden.test.ts`.**
  - Build the fixture in a temp directory and run `buildVaultIndex`.
  - If `process.env.UPDATE_GOLDEN === "1"`, write the JSON file. Otherwise `expect(snapshotForGolden(index)).toEqual(JSON.parse(golden))`.
- [ ] **Step 3: Generate the golden file from the current code.** Run `UPDATE_GOLDEN=1 npx vitest run tests/lib/obsidian/vault-golden.test.ts`, then inspect the JSON by hand: the draft is absent, mentions are capped at 3, and the NFD slug is NFC.
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian/vault-golden.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** (if git): `test: golden snapshot of vault index`

---

### Task 2: Extract the text helpers and the entry parser

**Files:**
- Create: `web/src/lib/obsidian/vault-text.ts`. Move into it, unchanged:
  - `toPosixPath`, `normalizeUnicode`, `stripMdExtension`, `safeDecodeURIComponent`, `parseStringList`, `buildNoteExcerpt`
  - `normalizeFrontmatterValue`, `normalizeFrontmatterRecord`, `stripObsidianComments`, `extractInlineTags`, `countNoteStats`, `parseFrontmatter`
  - `maskInlineCode`, `extractWikiLinksFromMarkdown`, `normalizeLinkTarget`, `escapeRegExp`, `extractUnlinkedSearchLines`

  Export them all.
- Create: `web/src/lib/obsidian/vault-entry.ts`
- Modify: `web/src/lib/obsidian/vault.ts`. Import from the new modules and re-export the public helpers (`stripObsidianComments`, `extractInlineTags`, `countNoteStats`), so existing imports keep working.
- Test: `web/tests/lib/obsidian/vault-entry.test.ts`

**Interfaces:**
- Produces, in `vault-entry.ts`:
  ```ts
  export interface ExtractedLink { target: string; lineText: string }
  export interface NoteEntry { kind: "note"; relPath: string; note: ObsidianNote; links: ExtractedLink[]; mentionTokens: ReadonlySet<string> }
  export interface CanvasEntry { kind: "canvas"; relPath: string; canvas: ObsidianCanvas }
  export interface AssetEntry { kind: "asset"; relPath: string }
  export type VaultEntry = NoteEntry | CanvasEntry | AssetEntry;
  export type VaultEntryKind = VaultEntry["kind"];
  export function classifyVaultPath(relPath: string): VaultEntryKind; // .md → note, .canvas → canvas, else asset (case-insensitive)
  export function parseVaultEntry(relPath: string, content: string | null): VaultEntry | null; // null for draft notes; throws on malformed frontmatter
  export function tokenizeForMentions(text: string): Set<string>; // lowercase tokens matching /[\p{L}\p{N}_]+/gu, no normalization
  export function compareVaultPaths(a: string, b: string): number; // segment-wise localeCompare (matches today's depth-first scan order)
  ```
- `relPath` is the NFC POSIX path, as `filePath` is today. `mentionTokens = tokenizeForMentions(extractUnlinkedSearchLines(content).join("\n"))`.

- [ ] **Step 1: Write the failing tests.**
  - `parseVaultEntry` builds an `ObsidianNote` equal to the fixture note from the golden file (title, tags merge order, aliases, description, `excerpt`, counts, subfolder-index slug).
  - A draft note returns `null`.
  - Malformed YAML (`---\ntitle: [\n---`) throws.
  - `.canvas` produces a `CanvasEntry` whose title has `.canvas` stripped.
  - `compareVaultPaths(["a/b.md", "a-c.md", "a.md"].sort(...))` gives the scan order produced by today's `scanVaultDirectory` on the same tree. Assert it against a temp-dir scan.
  - `tokenizeForMentions("Hệ thống, AI_v2!")` equals `new Set(["hệ", "thống", "ai_v2"])`.
- [ ] **Step 2:** `npx vitest run tests/lib/obsidian/vault-entry.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** Move the per-file logic out of `buildVaultIndex` into `parseVaultEntry`, and have `buildVaultIndex` call it.
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian`. Expected: all PASS, golden included.
- [ ] **Step 5: Commit**: `refactor: extract vault text helpers and entry parser`

---

### Task 3: O(1) link resolver

**Files:**
- Create: `web/src/lib/obsidian/link-resolver.ts`
- Modify: `web/src/lib/obsidian/vault.ts` (replace the body of `resolveWikiLink` with a delegation; delete the old body)
- Test: `web/tests/lib/obsidian/link-resolver.test.ts`

**Interfaces:**
- Consumes: `normalizeLinkTarget`, `normalizeUnicode` and `stripMdExtension` from `vault-text.ts`.
- Produces:
  ```ts
  export interface LinkResolver { resolve(target: string): { note: ObsidianNote | null; heading?: string } }
  export function getLinkResolver(index: VaultIndex): LinkResolver; // cached in WeakMap<VaultIndex, LinkResolver>
  ```
- Algorithm: iterate the notes once, sorted by slug. Fill each map only when the key is absent, so the first note in sorted order wins. Probe the maps in this order:
  1. `notesBySlug[notePart]`, then `exactStem`
  2. `lowerSlugOrStem` (both keys share one map)
  3. `exactBase` (file base and slug base share one map)
  4. `lowerBase`
  5. `exactSuffix`, then `lowerSuffix` (keys: every `"/"`-suffix of the slug and the stem, stored without the leading slash)
  6. `exactAlias`, then `lowerAlias`

  Lowercasing uses `toLowerCase()`, matching the current code.

- [ ] **Step 1: Write the failing tests.**
  - Each of the 6 steps wins over the later ones. Build a hand index where a lower-priority match exists for the same target.
  - Basename tie: `a/x.md` beats `b/x.md`.
  - `[[x.md]]`, `[[x#H]]` returns `heading: "H"`, `[[#H]]` returns `note: null`.
  - An NFD target resolves to the NFC note.
  - `getLinkResolver(index) === getLinkResolver(index)`.
  - Equivalence: for every link target in the rich fixture, the new `resolveWikiLink` equals a copy of the legacy implementation kept in the test file as `legacyResolve`.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3: Implement** `getLinkResolver` and delegate `resolveWikiLink` to it.
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian`. Expected: all PASS, golden included.
- [ ] **Step 5: Commit**: `perf: precomputed wikilink resolver`

---

### Task 4: On-demand unlinked mentions

**Files:**
- Create: `web/src/lib/obsidian/unlinked-mentions.ts`
- Modify:
  - `web/src/lib/obsidian/types.ts`: remove `unlinkedMentionsBySlug`.
  - `web/src/lib/obsidian/vault.ts`: remove the mentions block from the build; `getUnlinkedMentionsForSlug` delegates to the new module.
  - The four test files listed under Global Constraints.
- Test: `web/tests/lib/obsidian/unlinked-mentions.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function computeUnlinkedMentions(index: VaultIndex, targetSlug: string): UnlinkedMentionItem[];
  ```
- Caching:
  - Per snapshot, a `WeakMap<VaultIndex, { tokens: Map<string, Set<string>>, bySlug: Map<string, UnlinkedMentionItem[]> }>`.
  - The token map goes from token to the slugs of the notes that contain it.
  - Notes in hand-built indexes have no entry tokens, so compute their tokens with `tokenizeForMentions(extractUnlinkedSearchLines(note.rawContent).join("\n"))` the first time the snapshot is used.
- Candidates for a term: the intersection of the token sets of the term's tokens. Verify each candidate with the exact legacy regex on `extractUnlinkedSearchLines(source.rawContent)`. Iterate the candidates in slug order.

- [ ] **Step 1: Write the failing tests.**
  - The results equal the `mentions` section of the golden file for every slug.
  - A multi-word alias (`"Knowledge Graph"`) is found.
  - A Vietnamese title (`"Hệ thống"`) matches `"hệ thống"` in another note.
  - A term inside a wikilink, inline code or a fence is ignored.
  - The per-pair cap is 3.
  - Calling it twice returns the same array instance (cached).
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete the O(N²) block from `buildVaultIndex`.
- [ ] **Step 4:** `npx vitest run tests/lib && npx tsc --noEmit`. Expected: the tests PASS, and `tsc` shows no new errors beyond the 2 pre-existing ones (`LayoutProps`, `graph-view.tsx:207`).
- [ ] **Step 5: Commit**: `perf: compute unlinked mentions on demand`

---

### Task 5: Assembler and scan helpers

**Files:**
- Create: `web/src/lib/obsidian/vault-assemble.ts` (move `buildFileTree`, `sortTreeNodes`, `buildTagTree` and `finalizeTagNodes`, plus the backlinks/graph loop)
- Create: `web/src/lib/obsidian/vault-scan.ts` (I/O)
- Modify: `web/src/lib/obsidian/vault.ts`. `buildVaultIndex(dir)` becomes `assembleVaultIndex(await readAllEntries(dir))`. The ENOENT-root behaviour from batch 1 moves into `scanVaultFiles`.
- Test: `web/tests/lib/obsidian/vault-assemble.test.ts` and `web/tests/lib/obsidian/vault-scan.test.ts`

**Interfaces:**
- Produces, in `vault-assemble.ts`:
  ```ts
  export function assembleVaultIndex(entries: Iterable<VaultEntry>): VaultIndex;
  ```
  - Sort the entries by `compareVaultPaths`.
  - On a slug collision, the first entry wins and the rest trigger `console.warn`.
  - Records are built with `Object.create(null)`.
  - Links are resolved with `getLinkResolver` on a preliminary index.
  - Uses `NoteEntry.links` and never re-extracts them.
- Produces, in `vault-scan.ts`:
  ```ts
  export interface ScannedFile { diskPath: string; relPath: string; mtimeMs: number; size: number }
  // diskPath = on-disk relative POSIX path (raw); relPath = NFC
  export function scanVaultFiles(root: string, under?: string): Promise<ScannedFile[]>; // iterative walk, skips dot-segments and symlinks, [] if root (or `under`) is ENOENT
  export function readVaultEntry(root: string, file: ScannedFile): Promise<VaultEntry | null>; // null on ENOENT; on read or parse error: warn once per relPath+mtimeMs, return null
  export function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]>;
  export function readAllEntries(root: string): Promise<VaultEntry[]>; // scan + read with concurrency 32
  ```

- [ ] **Step 1: Write the failing tests.**
  - `assembleVaultIndex` on entries parsed from the fixture equals the golden file (minus mentions).
  - The `foo.md` / `foo/index.md` collision keeps `foo.md` and warns.
  - A file named `__proto__.md` becomes a normal entry and `Object.getPrototypeOf(index.notesBySlug) === null`.
  - `buildVaultIndex` with a malformed-YAML file indexes the others and warns once.
  - `scanVaultFiles` keeps NFD in `diskPath`, has NFC in `relPath`, and returns `[]` for a missing root.
  - `mapWithConcurrency` never has more than `limit` calls in flight (counter test).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.** Read files through `diskPath`; this also fixes NFD reads on Linux.
- [ ] **Step 4:** `npx vitest run tests/lib`. Expected: all PASS, golden and the existing `vault.test.ts` included. The old test "fails loudly when vault path is not a directory" must still pass: `scanVaultFiles` rethrows `ENOTDIR`.
- [ ] **Step 5: Commit**: `refactor: linear vault assembler and bounded scanner`

---

### Task 6: `VaultIndexService` (cold start, refresh, reconciliation)

**Files:**
- Create: `web/src/lib/obsidian/vault-service.ts` (no `server-only` guard: that package is not installed, and adding it would be a new dependency)
- Test: `web/tests/lib/obsidian/vault-service.test.ts`

**Interfaces:**
- Consumes: `scanVaultFiles`, `readVaultEntry`, `mapWithConcurrency` and `assembleVaultIndex`.
- Produces:
  ```ts
  export interface VaultIndexServiceOptions {
    root: string;
    reconcileIntervalMs?: number; // 5000
    watch?: boolean;              // true (Task 7 implements the watcher; this task ignores it)
    assemble?: (entries: Iterable<VaultEntry>) => VaultIndex; // test seam, defaults to assembleVaultIndex
  }
  export interface VaultIndexService {
    getVaultIndex(): Promise<VaultIndex>;
    markDirty(diskPaths: string[] | "all"): void; // used by the watcher; also a test seam
    readonly version: number;     // increments on every published snapshot
    close(): void;
  }
  export function createVaultIndexService(options: VaultIndexServiceOptions): VaultIndexService;
  ```
- State: `Map<diskPath, { mtimeMs, size, entry: VaultEntry | null }>` and `dirty: Set<diskPath>`.
- Refresh algorithm for one dirty path:
  - `stat` it.
  - **Directory:** run `scanVaultFiles(root, path)` and upsert every file below it, *and* delete the cached paths under that prefix that were not returned.
  - **File:** always re-read it.
  - **ENOENT:** delete the path itself and every cached path under it as a prefix.
- Reconciliation: if `Date.now() - lastReconcile > reconcileIntervalMs`, start a background `scanVaultFiles(root)`. Diff it against the cache by `(mtimeMs, size)`, plus additions and deletions, and feed the result into the dirty set. Do not await it.
- `getVaultIndex()`:
  - Cold start: await a shared promise. Clear the promise when it rejects.
  - Pending dirty paths: await the single-flight refresh.
  - Otherwise return the current snapshot.
  - A refresh that throws keeps the old snapshot and sets `needsFullScan`.

- [ ] **Step 1: Write the failing tests** (temp dirs, `watch: false`, `reconcileIntervalMs: 0`, using `vi.waitFor` for background work):
  - **"invariant"** – run a scripted sequence: add, edit, delete, rename a file, mkdir with notes, rm -r a folder. After each step, poll `getVaultIndex()` until the version changes, then deep-equal it against `JSON.parse(JSON.stringify(await buildVaultIndex(root)))` (compare in JSON form).
  - **"atomic save via rename"** – write `n.md.tmp`, then rename it onto `n.md`. The result has the new content and no `n.md.tmp` asset.
  - **"folder rename"** – rename `docs/` to `guides/` (10 notes). No `docs/*` slugs remain, and all `guides/*` slugs exist.
  - **"NFD filename edit"** – edit an NFD-named note twice. There is exactly one note with that NFC slug, holding the latest content.
  - **"bulk change converges"** – write 200 notes while calling `getVaultIndex()` concurrently in a loop. Every returned snapshot is internally consistent: every `backlinksBySlug` key and every backlink `sourceSlug` exists in `notesBySlug`, and every graph link endpoint is a graph node. The final snapshot equals a fresh build.
  - **"cold start single flight"** – `vi.spyOn(fs.promises, "readFile")`. Five parallel `getVaultIndex()` calls read each file exactly once.
  - **"assemble failure keeps snapshot"** – the `assemble` seam throws once after cold start. `getVaultIndex()` still resolves to the previous snapshot, and the next refresh recovers.
  - **"missing root appears later"** – the root starts missing (empty index). After `mkdir` plus a note, a later call shows the note.
  - **"malformed YAML skipped"** – the other notes are present.
  - **"cold start failure is retried"** – the `assemble` seam throws on the first call. The first `getVaultIndex()` rejects, and the second resolves.
- [ ] **Step 2:** Run the tests. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `createVaultIndexService` without the watcher.
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian/vault-service.test.ts`. Expected: PASS, and no test takes more than 5 s.
- [ ] **Step 5: Commit**: `feat: incremental vault index service`

---

### Task 7: Watcher, backoff and the default singleton

**Files:**
- Modify: `web/src/lib/obsidian/vault-service.ts`
- Test: `web/tests/lib/obsidian/vault-service-watch.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function getVaultIndex(): Promise<VaultIndex>; // default service on globalThis.__obsidianVaultIndexService, root = DEFAULT_VAULT_DIR
  export function getVaultIndexService(): VaultIndexService;
  ```
- Watcher:
  - `fs.watch(root, { recursive: true }, (event, filename) => …)`.
  - Ignore any path with a dot-prefixed segment.
  - A missing `filename` means `markDirty("all")`.
  - Debounce 100 ms, then start a refresh. `getVaultIndex()` awaits that pending refresh.
  - `fs.watch` throws: warn once and keep reconciliation only.
  - On `error` or `close`: run `markDirty("all")`, then re-create the watcher with the backoff 1 s → 2 s → 4 s … capped at 30 s, reset after a successful start.
  - `close()` stops the watcher and the timers.
- A watcher-reported file is always re-read (Review Focus 4). A stat-equal file is skipped only during reconciliation.

- [ ] **Step 1: Write the failing tests** (`watch: true`, `reconcileIntervalMs: 60_000`, so only the watcher can detect changes):
  - **"edit visible after save"** – after `writeFileSync`, `vi.waitFor(() => title changed, { timeout: 2000 })`.
  - **"same-size same-mtime edit via watcher"** – rewrite content of the same length, then `fs.utimesSync` back to the old mtime. The new content shows up.
  - **"dot paths ignored"** – writing `.obsidian/workspace.json` does not increment `version`.
  - **"watch failure falls back"** – stub `fs.watch` to throw. With `reconcileIntervalMs: 0`, changes are still picked up and exactly one warning is logged.
  - **"singleton stable across module reloads"** – `vi.resetModules()`, re-import, and `getVaultIndexService()` is the same instance.
  - Every test calls `close()` in `afterEach`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npx vitest run tests/lib/obsidian/vault-service-watch.test.ts tests/lib/obsidian/vault-service.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat: fs.watch-driven vault index refresh`

---

### Task 8: Wire up consumers and warm-up

**Files:**
- Modify:
  - `web/src/components/obsidian/vault-page.tsx:24`: `getCachedVaultIndex = cache(() => getVaultIndex())`.
  - `web/src/app/api/notes/[...slug]/route.ts`: use `getVaultIndex()` when no `vaultDir` override is passed to the handler factory; with an override, keep using `buildVaultIndex(vaultDir)`.
  - `web/src/app/api/search/route.ts`: same rule as the notes route.
  - `web/src/app/(workspace)/notes/[[...slug]]/page.tsx`: keep `buildVaultIndex()` in `generateStaticParams`.
- Create: `web/src/instrumentation.ts`. In `export async function register()`: when `process.env.NEXT_RUNTIME === "nodejs"`, dynamically import `@/lib/obsidian/vault-service` and call `getVaultIndex()` without awaiting it, catching and logging errors.
- Test: extend `web/tests/app/api/notes/*` and `web/tests/app/api/search/*` only if they construct handlers without `vaultDir`; otherwise there are no new tests.

- [ ] **Step 1:** Read `node_modules/next/dist/docs` for `instrumentation` and confirm that the `register` signature and the `NEXT_RUNTIME` value are still valid in 16.5.
- [ ] **Step 2: Implement** the wiring.
- [ ] **Step 3:** `npm test && npm run lint && npx tsc --noEmit`. Expected:
  - all tests PASS
  - lint shows only the 4 pre-existing `react-hooks/refs` errors in `graph-view.tsx`
  - `tsc` shows only the 2 pre-existing errors
- [ ] **Step 4: Manual check.**
  - Start the dev server as a preview: `timeout 4h npm run dev` (4-hour cap, per org policy).
  - Open a note.
  - Edit its title in `knowledge/`.
  - Reload: the new title appears without a restart.
  - Stop the dev server afterwards.
- [ ] **Step 5: Commit**: `feat: serve vault index from incremental service`

---

### Task 9: Benchmark

**Files:**
- Create: `web/scripts/bench-vault.bench.ts`, a single Vitest `it` with a 10-minute timeout. Vitest resolves the extensionless relative imports and the `@/` alias, which plain `node --experimental-strip-types` cannot.
- Create: `web/vitest.bench.config.ts`. Use `mergeConfig` on `vitest.config.ts` with `test.include: ["scripts/**/*.bench.ts"]`, so `npm test` never picks the benchmark up.
- Modify: `web/package.json`. Add the script `"bench:vault": "vitest run --config vitest.bench.config.ts"`.

**Interfaces:**
- Consumes: `createVaultIndexService`, `computeUnlinkedMentions`.
- Synthetic vault:
  - 20,000 notes, about 5 KB each.
  - 10 random wikilinks per note: 70% by basename, 20% by alias, 10% unresolved.
  - 0–3 aliases, 0–5 tags.
  - 100 folders.
  - Generated in `os.tmpdir()` and deleted at the end.

- [ ] **Step 1: Implement.** Print a table with these metrics:
  - cold start (ms)
  - warm `getVaultIndex()` p50/p95 over 200 calls
  - time from a single-file edit until `version` increments
  - first `computeUnlinkedMentions` call (ms)
  - `process.memoryUsage().heapUsed` after cold start (MB)
- [ ] **Step 2:** `npm run bench:vault`. Expected:
  - warm p95 < 50 ms
  - edit time < 2000 ms
  - mentions < 200 ms

  If a target is missed, report it with the numbers; do not tune the thresholds.
- [ ] **Step 3: Commit**: `chore: vault index benchmark`
