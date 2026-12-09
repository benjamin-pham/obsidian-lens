# Incremental Vault Index Service Design

**Date:** 2026-12-09
**Status:** Approved for planning (pending written-spec review)

## 1. Problem Statement

Every server request rebuilds the whole vault index from disk:

- `buildVaultIndex()` is called directly by `generateStaticParams`, `getCachedVaultIndex` (React `cache()`, so per-request only), `api/notes/[...slug]` and `api/search`. Hover previews and debounced search keystrokes each pay a full rebuild.
- A rebuild reads every file, parses frontmatter, resolves every wikilink and computes unlinked mentions in roughly O(N² · lines).
- `resolveWikiLink` re-sorts all notes on every call and then scans them linearly in up to 9 passes; the Markdown parser calls it twice per wikilink.

Under `cacheComponents: true`, the current async `fs.promises` reads inside `<Suspense>` are treated as uncached request-time data. That is why vault edits show up without a rebuild today, and that behaviour must be kept.

The target vault size is **2,000–20,000 notes**. At that scale a full rebuild per change (several seconds of I/O plus about 400M note pairs for mentions) is not viable.

## 2. Goals & Non-Goals

### Goals
- Vault files edited live (Obsidian Sync, git pull, manual edits) show up without a build or restart: in about 0.5 s with the watcher, and at most about 5 s plus the walk time through the fallback.
- On a 20,000-note vault, `getVaultIndex()` takes < 50 ms (p95) when the index is warm and nothing changed.
- After a single-file edit, the new snapshot is ready in < 2 s (practical target ≤ 500 ms).
- Wikilink resolution uses precomputed O(1) lookups, keeping today's priority order exactly.
- Unlinked mentions are computed on demand for one note: < 200 ms the first time on 20,000 notes, cached afterwards.
- One broken file (for example malformed YAML) never breaks the whole index.
- No new runtime dependencies.

### Non-Goals
- Shrinking the RSC payload the workspace layout sends (`tree`, `notes` and `graph` for the whole vault). That gets a separate spec.
- Search indexing: `searchVault` still scans the snapshot. Separate spec.
- Event-driven graph render loop: a separate sub-project.
- Multi-process or multi-instance deployments sharing one index. The design assumes a single Node process.
- Persisting the index to disk between restarts.

## 3. Architecture

`web/src/lib/obsidian/vault.ts` (about 1,100 lines) is split into focused units:

| Unit | File | Responsibility | Pure |
|---|---|---|---|
| Entry parser | `lib/obsidian/vault-entry.ts` | Turns one file into a `NoteEntry`: an `ObsidianNote`, the extracted wikilinks with their line text, and a mention token set. Draft notes become `null`. Code moves here from `buildVaultIndex`. | Yes |
| Link resolver | `lib/obsidian/link-resolver.ts` | Builds lookup maps once per snapshot (exact slug, file stem, basename, alias and path suffix, each exact and lowercase) and keeps today's 6-step priority. `resolveWikiLink(target, index)` keeps its signature; the maps are cached per index in a `WeakMap`. | Yes |
| Index assembler | `lib/obsidian/vault-assemble.ts` | Builds an immutable `VaultIndex` snapshot (tree, backlinks, outgoing links, graph, tagTree, assets) from entries, in time linear in the total number of links. No disk access. | Yes |
| Mentions | `lib/obsidian/unlinked-mentions.ts` | Computes unlinked mentions for one target note on demand. A token → note-slugs index, built once per snapshot, pre-filters candidates; the existing regex then verifies them on candidate lines, which are recomputed from `rawContent`. Results are cached per (snapshot, slug). | Yes |
| Index service | `lib/obsidian/vault-service.ts` | Server-only singleton: the entry cache keyed by `(path, mtimeMs, size)`, the `fs.watch` watcher, `stat` reconciliation, and snapshot publishing with a `version`. Public API: `getVaultIndex(): Promise<VaultIndex>`. | No (I/O) |

### Consumer changes
- `buildVaultIndex(dir)` stays as an uncached full build that runs the entry parser and the assembler over the whole vault. Existing tests and `generateStaticParams` keep using it.
- `getCachedVaultIndex`, `api/notes/[...slug]` and `api/search` switch to `getVaultIndex()`.
- `unlinkedMentionsBySlug` is removed from `VaultIndex`. `getUnlinkedMentionsForSlug(index, slug)` keeps its signature and delegates to the mentions module; `vault-page.tsx` is its only consumer.
- Snapshots are immutable. A request that is rendering keeps the snapshot it started with; the next request gets the newer one.

## 4. Data Flow

### 4.1 Service state
The service state is stored on `globalThis`, so Next dev hot reload does not create duplicate watchers.
- `entries: Map<path, { mtimeMs, size, kind: "note" | "canvas" | "asset", entry }>`
- `snapshot: VaultIndex & { version: number }`
- `dirtyPaths: Set<string>` and `needsFullScan: boolean`
- Factory: `createVaultIndexService({ root, reconcileIntervalMs = 5000, watch = true })`. The default instance points at `../knowledge`; tests pass temporary directories.

### 4.2 Lifecycle
1. **Cold start.** The first `getVaultIndex()` call runs a full scan: walk, `stat`, read, parse and assemble. Concurrent callers share one in-flight promise. An optional warm-up runs from `instrumentation.ts` `register()` on the Node.js runtime only.
2. **Watcher.** `fs.watch(root, { recursive: true })`.
   - Each event adds its path to `dirtyPaths`; paths with any dot-prefixed segment are ignored.
   - An event with no `filename`, or a watcher error, sets `needsFullScan`.
   - Events are debounced by 100 ms.
3. **Incremental refresh.**
   - For each dirty path, `stat` the file. If `mtimeMs` or `size` changed, re-read and re-parse it. On `ENOENT`, delete the entry. A rename is a delete plus an add.
   - Then re-assemble the snapshot from all entries.
   - Refreshes are single-flight. Changes that arrive during a refresh trigger exactly one more pass afterwards.
4. **Reconciliation fallback.** When `getVaultIndex()` runs and more than `reconcileIntervalMs` has passed since the last reconciliation, a background walk with `stat` (no file reads) diffs the tree against `entries`. This catches anything the watcher missed: network mounts, git checkouts, Docker volumes.

### 4.3 When a request waits

| Situation | Request behaviour |
|---|---|
| Cold start | Awaits the full scan |
| Watcher-reported `dirtyPaths` pending | Awaits the incremental refresh, so save-then-reload shows the change |
| Background reconciliation or full rescan | Served from the current snapshot without waiting |

### 4.4 Memory
Entries do not store pre-split mention lines. Each note keeps only its mention token set; candidate lines are recomputed from `rawContent` when needed, so about 100 MB of vault text is not duplicated.

## 5. Error Handling & Edge Cases

- **Unreadable or unparseable file** (permissions, malformed YAML): skip that file and `console.warn` once per (path, mtime); keep everything else. This changes today's behaviour, where one malformed YAML file makes `buildVaultIndex` throw.
- **File vanishes between `stat` and read:** treat it as deleted.
- **Missing vault root:** publish an empty snapshot and keep reconciling; the index fills in once the directory appears. This extends the batch-1 behaviour.
- **`fs.watch` unavailable or throws** (inotify limits, unsupported filesystem): warn once and run on `stat` reconciliation alone.
- **Watcher `error` or close:** set `needsFullScan` and recreate the watcher with backoff (1 s, 2 s, 4 s, …, capped at 30 s).
- **Assembly throws:** keep the previous snapshot, set `needsFullScan`, and retry on the next access. A half-built snapshot is never published.
- **Cold start fails:** that `getVaultIndex()` rejects, but the rejected promise is not cached, so the next call retries.
- **Immutability:** snapshots are swapped by reference and never mutated. Resolver and mentions caches use `WeakMap`s keyed by snapshot, so they are collected together with old snapshots.
- **Slug collision** (`foo.md` and `foo/index.md`): the file whose path sorts first wins deterministically, with a warning.
- **Prototype keys** (`__proto__`, `constructor`): internal lookups use `Map`. Public `VaultIndex` records are created with `Object.create(null)`.
- **Scale:** the directory walk is iterative, and content reads run with at most 32 files in flight to avoid exhausting file descriptors.
- **Symlinks:** behaviour is unchanged; `withFileTypes` entries that are neither `isFile()` nor `isDirectory()` are skipped.

## 6. Testing & Acceptance

### 6.1 Unit tests (Node environment, written test-first per unit)
- **Link resolver:** keeps the 6-step priority: exact, case-insensitive, basename, path suffix, alias, plus NFD/NFC, `.md` suffix and `#heading`. When two notes share a basename, the tie is broken by sorted slug, as today.
- **Mentions:** results match the legacy algorithm on fixtures, including the per-pair cap of 3, skipping code fences and links, and the 3-character minimum term length. The token pre-filter must not drop matches for Unicode or Vietnamese diacritics, or for multi-word terms.
- **Assembler:** backlinks, outgoing links, graph and tagTree are identical to the current output.

### 6.2 Golden regression test
Before splitting the code, build a rich fixture vault: aliases, subfolder index notes, NFD names, drafts, canvases, assets, unresolved links and nested tags. Record the **current** `buildVaultIndex` output, plus unlinked mentions for every note, as a JSON golden file. The new pipeline must reproduce it exactly.

### 6.3 Service integration tests (temporary directories, with and without the watcher)
- **Core invariant:** after any sequence of add, edit, delete, rename and folder create/delete followed by `getVaultIndex()`, the snapshot deep-equals a fresh `buildVaultIndex` of the same directory, ignoring `version`.
- Concurrent cold-start calls read each file only once.
- A malformed YAML file is skipped and the rest of the vault is indexed.
- A vault root that is missing at first and created later gets indexed.
- With `watch: false`, `stat` reconciliation still picks up changes.
- When assembly throws, the previous snapshot is kept.

### 6.4 Benchmark (script, not part of `npm test`)
`web/scripts/bench-vault.ts` generates a synthetic 20,000-note vault (about 5 KB per note, about 10 wikilinks and a few aliases each) and measures:

| Metric | Target |
|---|---|
| Cold start | Recorded only |
| Warm `getVaultIndex()` with no changes | < 50 ms p95 |
| Single-file edit until the new snapshot is ready | < 2 s (practical ≤ 500 ms) |
| First unlinked-mentions query for one note | < 200 ms |
| Heap after cold start | Recorded only |

### 6.5 Acceptance
- `npm test`, `npm run lint` and `tsc` introduce no new errors.
- The golden test and the service invariant tests pass.
- The benchmark meets the targets above.
- Manual check on `next dev` with the real vault: editing a note in `knowledge/` shows up on reload without a restart.
