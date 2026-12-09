import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { VaultIndex } from "./types";
import { assembleVaultIndex } from "./vault-assemble";
import { classifyVaultPath, type VaultEntry } from "./vault-entry";
import {
  mapWithConcurrency,
  readVaultEntryReusing,
  scanVaultFiles,
  type ScannedFile,
} from "./vault-scan";
import { DEFAULT_VAULT_DIR } from "./vault";
import { normalizeUnicode } from "./vault-text";

export interface VaultIndexServiceOptions {
  root: string;
  /** Minimum gap between background reconciliation scans. Default 5000. */
  reconcileIntervalMs?: number;
  /**
   * Watch the root recursively with fs.watch (debounced 100 ms). Reconciliation
   * still runs as a safety net. Default true.
   */
  watch?: boolean;
  /**
   * Test seam; defaults to assembleVaultIndex. `previous` is the current
   * snapshot (null on cold start), for reuse between snapshots.
   */
  assemble?: (entries: Iterable<VaultEntry>, previous: VaultIndex | null) => VaultIndex;
  /**
   * Test seam for the clock (reconciliation interval, refresh failure backoff,
   * watcher health before its restart backoff resets). Only elapsed time is
   * used, so the default is the monotonic performance.now(): cacheComponents
   * rejects Date.now() during prerender, but does not guard performance.now().
   */
  now?: () => number;
}

export interface VaultIndexService {
  getVaultIndex(): Promise<VaultIndex>;
  /** Raw relative POSIX on-disk paths (files or folders), or "all" for a full scan diff. */
  markDirty(diskPaths: string[] | "all"): void;
  /** Increments on every published snapshot (cold start publishes version 1). */
  readonly version: number;
  /**
   * Stops all future work. Afterwards getVaultIndex() resolves to the last
   * published snapshot (no refresh, no reconciliation), or rejects if no
   * snapshot was ever built; markDirty() is a no-op.
   */
  close(): void;
  /**
   * Resolves once no cold start, refresh round or reconciliation scan is in
   * flight (work started before close() still finishes). For tests/shutdown.
   */
  whenIdle(): Promise<void>;
}

interface CacheRecord {
  mtimeMs: number;
  size: number;
  /** null: the file could not be read (vanished or unreadable). */
  entry: VaultEntry | null;
  /** Hash of the bytes `entry` was parsed from: an identical re-read skips parsing. */
  contentHash?: string;
}

const DEFAULT_RECONCILE_INTERVAL_MS = 5000;
const READ_CONCURRENCY = 32;
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
const WATCH_DEBOUNCE_MS = 100;
/** A watcher must stay up this long before its restart backoff resets. */
const WATCH_HEALTHY_MS = 10_000;

/** Watcher result meaning "the name is unknown: diff the whole vault". */
const WATCH_ALL = Symbol("watch-all");

function errCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

function errMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Normalizes a dirty path: strips trailing slashes. Returns "" for the vault
 * root, or null for paths that must be ignored (absolute, empty/`.`/`..`
 * segments, dot-prefixed segments such as `.obsidian/...`).
 */
function normalizeDirtyPath(raw: string): string | null {
  const p = raw.replace(/\/+$/, "");
  if (p === "") return raw === "" ? "" : null;
  for (const seg of p.split("/")) {
    if (seg === "" || seg.startsWith(".")) return null;
  }
  return p;
}

/**
 * Maps an fs.watch filename (relative to the root, string or Buffer) to a raw
 * POSIX dirty path. The on-disk bytes are kept as-is (no NFC), trailing
 * slashes are stripped. A missing or empty name means WATCH_ALL; dot-prefixed
 * segments (`.obsidian/...`, `.note.md.swp`) and `.`/`..` yield null.
 */
function watchFilenameToDirtyPath(
  filename: string | Buffer | null | undefined
): string | typeof WATCH_ALL | null {
  if (filename == null) return WATCH_ALL;
  let p = typeof filename === "string" ? filename : filename.toString("utf8");
  if (path.sep !== "/") p = p.split(path.sep).join("/");
  if (p.replace(/\/+$/, "") === "") return WATCH_ALL;
  return normalizeDirtyPath(p);
}

/**
 * A note/canvas whose last read failed (entry null) must not take the stat
 * shortcut: chmod and similar fixes change neither mtime nor size.
 */
function needsRetry(diskPath: string, rec: CacheRecord): boolean {
  return rec.entry === null && classifyVaultPath(diskPath) !== "asset";
}

/** Cached files re-hashed per reconcile round when no watcher is running. */
const REHASH_BATCH = 50;

function isStale(f: ScannedFile, rec: CacheRecord | undefined): boolean {
  return !rec || rec.mtimeMs !== f.mtimeMs || rec.size !== f.size || needsRetry(f.diskPath, rec);
}

/** First index in sorted `keys` whose value is >= `target` (code-unit order). */
function lowerBound(keys: string[], target: string): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Same parsed result => keep the old entry object (preserves per-note caches).
 * Notes compare the whole note record: `rawContent` is only the body, so a
 * frontmatter-only edit (title, tags, aliases...) must not count as unchanged.
 * Links and mention tokens derive from the body, which the record includes.
 * Deep strict equality, not JSON: `.inf`/`.nan` (both `null` in JSON) and
 * `-0`/`0` must count as different.
 */
function sameContent(a: VaultEntry, b: VaultEntry): boolean {
  if (a.kind !== b.kind || a.relPath !== b.relPath) return false;
  if (a.kind === "note") return isDeepStrictEqual(a.note, (b as typeof a).note);
  if (a.kind === "canvas") return a.canvas.rawJson === (b as typeof a).canvas.rawJson;
  return true;
}

/**
 * Files queued for reading in one refresh round, in insertion order (Map
 * semantics), with an index of the queued keys under every ancestor folder:
 * removing a folder's queued files must not be a pass over the whole queue
 * per dirty path (quadratic for a burst of watcher events).
 */
class PendingReads {
  private readonly files = new Map<string, ScannedFile>();
  private readonly byFolder = new Map<string, Set<string>>();

  has(key: string): boolean {
    return this.files.has(key);
  }

  set(key: string, file: ScannedFile): void {
    if (!this.files.has(key)) {
      let i = key.indexOf("/");
      while (i >= 0) {
        const folder = key.slice(0, i);
        let keys = this.byFolder.get(folder);
        if (!keys) {
          keys = new Set();
          this.byFolder.set(folder, keys);
        }
        keys.add(key);
        i = key.indexOf("/", i + 1);
      }
    }
    this.files.set(key, file);
  }

  delete(key: string): void {
    if (!this.files.delete(key)) return;
    let i = key.indexOf("/");
    while (i >= 0) {
      const folder = key.slice(0, i);
      const keys = this.byFolder.get(folder);
      keys?.delete(key);
      if (keys?.size === 0) this.byFolder.delete(folder);
      i = key.indexOf("/", i + 1);
    }
  }

  /** Deletes every key under `folder/` except those in `keep`. */
  deleteUnder(folder: string, keep?: Set<string>): void {
    const keys = this.byFolder.get(folder);
    if (!keys) return;
    for (const key of [...keys]) if (!keep?.has(key)) this.delete(key);
  }

  deleteAll(keep?: Set<string>): void {
    for (const key of [...this.files.keys()]) if (!keep?.has(key)) this.delete(key);
  }

  values(): IterableIterator<ScannedFile> {
    return this.files.values();
  }
}

type PathProbe =
  | { kind: "gone"; path: string }
  | { kind: "file"; path: string; file: ScannedFile }
  | { kind: "dir"; path: string; files: ScannedFile[] };

export function createVaultIndexService(options: VaultIndexServiceOptions): VaultIndexService {
  const root = path.resolve(options.root);
  const reconcileIntervalMs = options.reconcileIntervalMs ?? DEFAULT_RECONCILE_INTERVAL_MS;
  const assemble = options.assemble ?? assembleVaultIndex;
  const now = options.now ?? (() => performance.now());

  let cache = new Map<string, CacheRecord>();
  let dirty = new Set<string>();
  // Some queued path came from the watcher or markDirty(paths), not only from
  // a background reconciliation scan.
  let dirtyBlocks = false;
  let needsFullScan = false;
  let snapshot: VaultIndex | null = null;
  let version = 0;
  let closed = false;

  let coldStart: Promise<void> | null = null;
  // The last cold start error, rethrown during its backoff window.
  let coldStartError: unknown = null;
  let refreshing: Promise<boolean> | null = null;
  // Whether requests await the in-flight round (spec 4.3): only rounds with
  // targeted dirty paths do; full rescans and recovery rounds do not.
  let refreshingBlocks = false;
  let reconciling = false;
  // Every in-flight async job (cold start, refresh round, reconciliation).
  const inFlight = new Set<Promise<unknown>>();
  const track = <T>(job: Promise<T>): Promise<T> => {
    inFlight.add(job);
    const untrack = () => {
      inFlight.delete(job);
    };
    job.then(untrack, untrack);
    return job;
  };
  let lastReconcile = 0;
  let rehashCursor = "";
  // Consecutive failed refresh rounds (or cold starts) and the time before
  // which none is retried.
  let failures = 0;
  let backoffUntil = 0;

  // Watcher state. The restart backoff is independent of the refresh backoff.
  let watcher: fs.FSWatcher | null = null;
  let watcherStarts = 0;
  let watcherRestartAttempts = 0;
  let watcherStartedAt = 0;
  let watcherRestartTimer: NodeJS.Timeout | null = null;
  let watchFailureWarned = false;
  let debounceTimer: NodeJS.Timeout | null = null;
  let pendingWatchPaths = new Set<string>();
  let pendingWatchAll = false;

  const hasDirty = () => dirty.size > 0 || needsFullScan;
  // Targeted paths a request must wait for. After a failure they are part of
  // the recovery round, which (being a full rescan) serves the old snapshot.
  const hasBlockingDirty = () => dirtyBlocks && dirty.size > 0 && failures === 0;
  // A function, not an inline read: `refreshing` changes across awaits.
  const isRefreshing = () => refreshing !== null;
  const inBackoff = () => failures > 0 && now() < backoffUntil;

  const assembleFrom = (records: Map<string, CacheRecord>): VaultIndex => {
    const entries: VaultEntry[] = [];
    for (const rec of records.values()) if (rec.entry) entries.push(rec.entry);
    return assemble(entries, snapshot);
  };

  const publish = (next: VaultIndex, nextCache: Map<string, CacheRecord>) => {
    cache = nextCache;
    snapshot = next;
    version++;
  };

  async function runColdStart(): Promise<void> {
    // The full scan covers everything marked so far; later marks stay queued.
    dirty = new Set();
    dirtyBlocks = false;
    needsFullScan = false;
    const files = await scanVaultFiles(root);
    const results = await mapWithConcurrency(files, READ_CONCURRENCY, (f) =>
      readVaultEntryReusing(root, f)
    );
    const next = new Map<string, CacheRecord>();
    files.forEach((f, i) => {
      const { entry, contentHash } = results[i];
      next.set(f.diskPath, { mtimeMs: f.mtimeMs, size: f.size, entry, contentHash });
    });
    const index = assembleFrom(next);
    lastReconcile = now();
    publish(index, next);
  }

  /**
   * True when `prefix` is a real directory (not a symlink). lstat on a deeper
   * path follows symlinked ancestors, so every ancestor is checked explicitly;
   * results are memoized per round.
   */
  function isRealDir(prefix: string, memo: Map<string, Promise<boolean>>): Promise<boolean> {
    let result = memo.get(prefix);
    if (!result) {
      result = fs.promises.lstat(path.join(root, ...prefix.split("/"))).then(
        (st) => st.isDirectory(),
        (error) => {
          const code = errCode(error);
          if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" || code === "EPERM") return false;
          throw error;
        }
      );
      memo.set(prefix, result);
    }
    return result;
  }

  async function ancestorsAreRealDirs(
    p: string,
    memo: Map<string, Promise<boolean>>
  ): Promise<boolean> {
    const segments = p.split("/");
    const checks: Promise<boolean>[] = [];
    for (let i = 1; i < segments.length; i++) {
      checks.push(isRealDir(segments.slice(0, i).join("/"), memo));
    }
    return (await Promise.all(checks)).every(Boolean);
  }

  async function probe(p: string, memo: Map<string, Promise<boolean>>): Promise<PathProbe> {
    if (!(await ancestorsAreRealDirs(p, memo))) return { kind: "gone", path: p };
    let st: fs.Stats;
    try {
      st = await fs.promises.lstat(path.join(root, ...p.split("/")));
    } catch (error) {
      const code = errCode(error);
      // EACCES/EPERM: unreadable counts as gone, consistent with the scan skip.
      if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" || code === "EPERM") {
        return { kind: "gone", path: p };
      }
      throw error;
    }
    // p itself was lstat'ed (not a symlink) and its ancestors are real dirs,
    // so scanning under it cannot leave the vault.
    if (st.isDirectory()) {
      try {
        return { kind: "dir", path: p, files: await scanVaultFiles(root, p) };
      } catch (error) {
        const code = errCode(error);
        if (code === "EACCES" || code === "EPERM") return { kind: "gone", path: p };
        throw error;
      }
    }
    if (st.isFile()) {
      return {
        kind: "file",
        path: p,
        file: { diskPath: p, relPath: normalizeUnicode(p), mtimeMs: st.mtimeMs, size: st.size },
      };
    }
    // Symlinks and special files are not indexed (matches scanVaultFiles).
    return { kind: "gone", path: p };
  }

  /** One refresh round. Never rejects; resolves false when the round failed. */
  async function refresh(): Promise<boolean> {
    const full = needsFullScan;
    const paths = dirty;
    needsFullScan = false;
    dirty = new Set();
    dirtyBlocks = false;

    try {
      // Work on a copy: the committed cache only changes together with a
      // published snapshot, so a failed round leaves both untouched.
      const work = new Map(cache);
      let changed = false;
      const toRead = new PendingReads();

      const removeKey = (key: string) => {
        const rec = work.get(key);
        if (!rec) return;
        work.delete(key);
        toRead.delete(key);
        if (rec.entry) changed = true;
      };
      // Keys sorted once per round (lazily) so prefix removal is a binary
      // search, not a full pass per dirty path. `work` only shrinks until the
      // reads below, so the list stays a superset; `work.has` filters it.
      let sortedKeys: string[] | null = null;
      const removeUnder = (prefix: string, keep?: Set<string>) => {
        if (prefix === "") {
          for (const key of [...work.keys()]) if (!keep?.has(key)) removeKey(key);
          toRead.deleteAll(keep);
          return;
        }
        const pre = `${prefix}/`;
        sortedKeys ??= [...work.keys()].sort();
        for (let i = lowerBound(sortedKeys, pre); i < sortedKeys.length; i++) {
          const key = sortedKeys[i];
          if (!key.startsWith(pre)) break;
          if (work.has(key) && !keep?.has(key)) removeKey(key);
        }
        // Files queued earlier this round (new ones are not in `work` yet).
        toRead.deleteUnder(prefix, keep);
      };
      const upsertIfStale = (f: ScannedFile) => {
        if (!isStale(f, work.get(f.diskPath))) return;
        if (!toRead.has(f.diskPath)) toRead.set(f.diskPath, f);
      };
      const applyScan = (prefix: string, files: ScannedFile[]) => {
        removeUnder(prefix, new Set(files.map((f) => f.diskPath)));
        for (const f of files) upsertIfStale(f);
      };

      if (full || paths.has("")) {
        applyScan("", await scanVaultFiles(root));
      }

      const ancestorMemo = new Map<string, Promise<boolean>>();
      const probes = await mapWithConcurrency(
        [...paths].filter((p) => p !== ""),
        READ_CONCURRENCY,
        (p) => probe(p, ancestorMemo)
      );
      for (const pr of probes) {
        if (pr.kind === "gone") {
          removeKey(pr.path);
          removeUnder(pr.path);
        } else if (pr.kind === "dir") {
          removeKey(pr.path);
          applyScan(pr.path, pr.files);
        } else {
          removeUnder(pr.path);
          // A path reported as dirty is always re-read, even with equal stats.
          toRead.set(pr.path, pr.file);
        }
      }

      const files = [...toRead.values()];
      // Byte-identical re-reads (e.g. a burst of watcher events for files
      // the cold start already read) reuse the old entry without parsing.
      const results = await mapWithConcurrency(files, READ_CONCURRENCY, (f) =>
        readVaultEntryReusing(root, f, work.get(f.diskPath))
      );
      files.forEach((f, i) => {
        const prev = work.get(f.diskPath)?.entry ?? null;
        let { entry } = results[i];
        if (prev && entry && sameContent(prev, entry)) entry = prev;
        else if (prev !== entry) changed = true;
        const { contentHash } = results[i];
        work.set(f.diskPath, { mtimeMs: f.mtimeMs, size: f.size, entry, contentHash });
      });

      if (changed) {
        // Fully assembled before anything is published.
        publish(assembleFrom(work), work);
      } else {
        cache = work; // stat-only updates; the snapshot is unchanged
      }
      failures = 0;
      backoffUntil = 0;
      return true;
    } catch (error) {
      needsFullScan = true;
      for (const p of paths) dirty.add(p);
      failures++;
      const delay = Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
      backoffUntil = now() + delay;
      console.warn(
        `[vault] incremental refresh failed (${failures} in a row, retry in ${delay} ms), keeping previous snapshot: ${errMessage(error)}`
      );
      return false;
    }
  }

  /** Single flight: joins the in-flight round or starts a new one. */
  function ensureRefresh(): Promise<boolean> {
    if (refreshing) return refreshing;
    // Decided before refresh() takes the dirty set (synchronously).
    refreshingBlocks = hasBlockingDirty();
    const round = track(refresh());
    refreshing = round;
    // Registered before any awaiter, so awaiters resume after this runs.
    void round.then((ok) => {
      if (refreshing === round) refreshing = null;
      // Drain marks that arrived mid-round. Not after a failure: that would
      // spin on a persistent error; the next getVaultIndex() retries instead.
      if (ok && !closed && hasDirty()) void ensureRefresh();
    });
    return round;
  }

  function maybeReconcile(): void {
    if (closed || reconciling || now() - lastReconcile <= reconcileIntervalMs) return;
    // The recovery round after a backoff does a full scan anyway.
    if (inBackoff()) return;
    reconciling = true;
    lastReconcile = now();
    void track((async () => {
      try {
        const files = await scanVaultFiles(root);
        if (closed) return;
        const changed: string[] = [];
        const seen = new Set<string>();
        for (const f of files) {
          seen.add(f.diskPath);
          if (isStale(f, cache.get(f.diskPath))) changed.push(f.diskPath);
        }
        for (const key of cache.keys()) if (!seen.has(key)) changed.push(key);
        // Without a watcher, same-size same-mtime edits are invisible to isStale:
        // re-hash a rotating batch of cached files each round.
        if (!watcher) {
          const keys = [...cache.keys()].filter((k) => seen.has(k)).sort();
          if (keys.length > 0) {
            const start = lowerBound(keys, rehashCursor);
            const n = Math.min(REHASH_BATCH, keys.length);
            for (let i = 0; i < n; i++) changed.push(keys[(start + i) % keys.length]);
            rehashCursor = keys[(start + n - 1) % keys.length] + "\0";
          }
        }
        // Background work: requests are not made to wait for these (spec 4.3).
        if (changed.length > 0) markDirty(changed, false);
      } catch (error) {
        console.warn(`[vault] reconciliation scan failed: ${errMessage(error)}`);
      } finally {
        reconciling = false;
      }
    })());
  }

  /**
   * Queues dirty paths without starting a refresh. `blocking`: requests await
   * the round that handles them (watcher events, explicit markDirty(paths)).
   */
  function queueDirty(diskPaths: Iterable<string> | "all", blocking = true): void {
    if (diskPaths === "all") {
      needsFullScan = true;
      return;
    }
    for (const raw of diskPaths) {
      const p = normalizeDirtyPath(raw);
      if (p !== null) {
        dirty.add(p);
        if (blocking) dirtyBlocks = true;
      }
    }
  }

  function startRefreshIfDirty(): void {
    // During a failure backoff marks are only queued; the recovery round
    // (first getVaultIndex() after the backoff) does a full scan diff.
    if (snapshot && hasDirty() && !inBackoff()) void ensureRefresh();
  }

  function markDirty(diskPaths: string[] | "all", blocking = true): void {
    if (closed) return;
    queueDirty(diskPaths, blocking);
    startRefreshIfDirty();
  }

  /** Hands the debounced watcher batch to one refresh round. */
  function flushWatchBatch(): void {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const all = pendingWatchAll;
    const paths = pendingWatchPaths;
    pendingWatchAll = false;
    pendingWatchPaths = new Set();
    if (closed) return;
    // Queue both before starting: refresh() swaps the dirty set synchronously.
    if (all) queueDirty("all");
    queueDirty(paths);
    startRefreshIfDirty();
  }

  function onWatchEvent(_event: string, filename: string | Buffer | null): void {
    if (closed) return;
    const p = watchFilenameToDirtyPath(filename);
    if (p === null) return;
    if (p === WATCH_ALL) pendingWatchAll = true;
    else pendingWatchPaths.add(p);
    // Fixed window (not re-armed per event) so a write storm cannot starve it.
    if (!debounceTimer) {
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        flushWatchBatch();
      }, WATCH_DEBOUNCE_MS);
      debounceTimer.unref();
    }
  }

  function scheduleWatcherRestart(): void {
    if (closed || watcherRestartTimer) return;
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** watcherRestartAttempts, BACKOFF_MAX_MS);
    watcherRestartAttempts++;
    watcherRestartTimer = setTimeout(() => {
      watcherRestartTimer = null;
      startWatcher();
    }, delay);
    watcherRestartTimer.unref();
  }

  /** The watcher reported an error or closed on its own: diff everything, re-create. */
  function onWatcherDown(w: fs.FSWatcher, error?: unknown): void {
    if (closed || watcher !== w) return; // our own close(), or a stale watcher
    watcher = null;
    // Reset the backoff only for a watcher that stayed healthy long enough;
    // one that dies right after every start keeps backing off (no 1 s loop).
    if (now() - watcherStartedAt >= WATCH_HEALTHY_MS) watcherRestartAttempts = 0;
    // Spec 5: warn once per service lifetime (shared with the synchronous
    // failure in startWatcher); restarts after that stay silent.
    if (error !== undefined && !watchFailureWarned) {
      watchFailureWarned = true;
      console.warn(`[vault] fs.watch error, restarting: ${errMessage(error)}`);
    }
    markDirty("all");
    try {
      w.close();
    } catch {
      // already closed
    }
    scheduleWatcherRestart();
  }

  function startWatcher(): void {
    if (closed || watcher) return;
    let w: fs.FSWatcher;
    try {
      w = fs.watch(root, { recursive: true }, onWatchEvent);
    } catch (error) {
      if (!watchFailureWarned) {
        watchFailureWarned = true;
        console.warn(
          `[vault] fs.watch unavailable for ${root}; relying on reconciliation and retrying: ${errMessage(error)}`
        );
      }
      scheduleWatcherRestart();
      return;
    }
    w.unref();
    watcher = w;
    watcherStartedAt = now();
    w.on("error", (error) => onWatcherDown(w, error));
    w.on("close", () => onWatcherDown(w));
    // Events were missed while no watcher was running.
    if (watcherStarts++ > 0) markDirty("all");
  }

  /** Starts a cold start, backing off after failures like refresh rounds do. */
  function startColdStart(): Promise<void> {
    const job = track(runColdStart()).then(
      () => {
        coldStartError = null;
        failures = 0;
        backoffUntil = 0;
      },
      (error: unknown) => {
        coldStart = null;
        coldStartError = error;
        failures++;
        backoffUntil = now() + Math.min(BACKOFF_BASE_MS * 2 ** (failures - 1), BACKOFF_MAX_MS);
        throw error;
      }
    );
    return job;
  }

  async function getVaultIndex(): Promise<VaultIndex> {
    // Never wait out the debounce: hand pending watcher paths over right away.
    if (debounceTimer) flushWatchBatch();
    if (!snapshot) {
      if (closed) throw new Error("VaultIndexService is closed");
      if (!coldStart) {
        // Not cached, but not retried on every request either.
        if (coldStartError !== null && inBackoff()) throw coldStartError;
        coldStart = startColdStart();
      }
      await coldStart;
    }
    // close() during a cold start: the cold start still completes and publishes,
    // and that snapshot is returned; no reconciliation or refresh runs afterwards.
    if (closed) return snapshot!;

    maybeReconcile();

    // Spec 4.3: targeted dirty paths (watcher events, markDirty(paths)) are
    // awaited so save-then-reload shows the change; a full rescan (watcher
    // restart, recovery after a failure, markDirty("all")) serves the current
    // snapshot and the next request picks up its result.
    if (refreshing) {
      if (!refreshingBlocks && !hasBlockingDirty()) return snapshot!;
      const ok = await refreshing;
      if (!ok) return snapshot!;
      // At most one follow-up round (possibly the one auto-chained when the
      // awaited round finished), so a write storm cannot starve readers.
      if (!closed && (isRefreshing() || hasDirty())) {
        const round = ensureRefresh();
        if (refreshingBlocks) await round;
      }
    } else if (hasDirty() && !inBackoff()) {
      const round = ensureRefresh();
      if (refreshingBlocks) await round;
    }
    return snapshot!;
  }

  async function whenIdle(): Promise<void> {
    // A pending debounce is a refresh about to start: hand it over first.
    if (debounceTimer) flushWatchBatch();
    // Loop: a finishing round may chain a follow-up round.
    while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
  }

  if (options.watch ?? true) startWatcher();

  return {
    getVaultIndex,
    markDirty: (diskPaths) => markDirty(diskPaths),
    whenIdle,
    get version() {
      return version;
    },
    close() {
      closed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (watcherRestartTimer) clearTimeout(watcherRestartTimer);
      debounceTimer = null;
      watcherRestartTimer = null;
      pendingWatchPaths = new Set();
      pendingWatchAll = false;
      const w = watcher;
      watcher = null; // makes the watcher's own "close" event a no-op
      try {
        w?.close();
      } catch {
        // already closed
      }
    },
  };
}

declare global {
  // A global `var` is the only way to type a globalThis property.
  var __obsidianVaultIndexService: VaultIndexService | undefined;
}

/**
 * The process-wide service for DEFAULT_VAULT_DIR. Kept on globalThis so it
 * survives module reloads (dev HMR, vi.resetModules) without a second watcher.
 * Because it survives HMR on purpose, `next dev` keeps using the parser/entry
 * modules it was created with: edits to them need a dev server restart.
 */
export function getVaultIndexService(): VaultIndexService {
  // During `next build` the vault is a fixed input: no watcher. Starting one in
  // a prerender worker trips cacheComponents' Date.now() guard (Node's
  // recursive watcher reads the clock) and serves no later request anyway.
  const building = process.env.NEXT_PHASE === "phase-production-build";
  globalThis.__obsidianVaultIndexService ??= createVaultIndexService({
    root: DEFAULT_VAULT_DIR,
    watch: !building,
  });
  return globalThis.__obsidianVaultIndexService;
}

export function getVaultIndex(): Promise<VaultIndex> {
  return getVaultIndexService().getVaultIndex();
}
