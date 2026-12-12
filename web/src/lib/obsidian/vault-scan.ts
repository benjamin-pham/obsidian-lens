import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openWithinRoot } from "./safe-open";
import { parseVaultEntry, type VaultEntry } from "./vault-entry";
import { normalizeUnicode } from "./vault-text";

export interface ScannedFile {
  /** On-disk relative POSIX path, raw (may be NFD). Always read through this. */
  diskPath: string;
  /** NFC-normalized relative POSIX path used for slugs and keys. */
  relPath: string;
  mtimeMs: number;
  size: number;
}

const READ_CONCURRENCY = 32;

/** Larger .md/.canvas sources are skipped: parsing them would stall the server. */
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const oversizedWarned = new Set<string>();
const MAX_OVERSIZED_WARNED = 1000;

function warnOversizedOnce(relPath: string): void {
  if (oversizedWarned.has(relPath)) return;
  if (oversizedWarned.size >= MAX_OVERSIZED_WARNED) oversizedWarned.clear();
  oversizedWarned.add(relPath);
  console.warn(`[vault] skipping oversized file: ${relPath}`);
}

const unreadableDirWarned = new Set<string>();

function warnUnreadableDirOnce(relDir: string, code?: string, kind: "directory" | "file" = "directory"): void {
  const key = `${kind}:${relDir}`;
  if (unreadableDirWarned.has(key)) return;
  if (unreadableDirWarned.size >= MAX_OVERSIZED_WARNED) unreadableDirWarned.clear();
  unreadableDirWarned.add(key);
  console.warn(`[vault] skipping unreadable ${kind}: ${relDir}${code ? ` (${code})` : ""}`);
}

function errCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker);
  await Promise.all(workers);
  return results;
}

/**
 * Iterative walk (no recursion depth limits). Skips dot-prefixed names and
 * symlinks. A missing root or `under` yields []; other errors on the root
 * (e.g. ENOTDIR) propagate. Directories vanishing mid-walk are skipped.
 */
export async function scanVaultFiles(root: string, under?: string): Promise<ScannedFile[]> {
  const resolvedRoot = path.resolve(root);
  const startSegments = under ? under.split("/") : [];
  // Never escape the root or enter hidden dirs: reject ".", "..", dot-prefixed and empty segments.
  if (startSegments.some((seg) => seg === "" || seg.startsWith("."))) return [];
  const files: ScannedFile[] = [];
  const stack: string[][] = [startSegments];
  let first = true;

  while (stack.length > 0) {
    const segments = stack.pop()!;
    const dirPath = path.join(resolvedRoot, ...segments);
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch (error) {
      const code = errCode(error);
      if (code === "ENOENT") {
        if (first) return [];
        continue;
      }
      // Any unreadable subdirectory (EACCES, ENAMETOOLONG, EIO, ...) must not
      // fail the whole scan; the root still does.
      if (!first) {
        warnUnreadableDirOnce(segments.join("/"), code);
        continue;
      }
      throw error;
    }
    first = false;

    const fileNames: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) stack.push([...segments, entry.name]);
      else if (entry.isFile()) fileNames.push(entry.name);
    }

    const scanned = await mapWithConcurrency(fileNames, READ_CONCURRENCY, async (name) => {
      try {
        const st = await fs.promises.stat(path.join(dirPath, name));
        if (!st.isFile()) return null;
        const diskPath = [...segments, name].join("/");
        const relPath = normalizeUnicode(diskPath);
        if (st.size > MAX_SOURCE_BYTES && /\.(md|canvas)$/i.test(name)) {
          warnOversizedOnce(relPath);
          return null;
        }
        const file: ScannedFile = {
          diskPath,
          relPath,
          mtimeMs: st.mtimeMs,
          size: st.size,
        };
        return file;
      } catch (error) {
        const code = errCode(error);
        if (code === "ENOENT") return null;
        // One unreadable file must not freeze the index: skip it, warn once.
        warnUnreadableDirOnce([...segments, name].join("/"), code, "file");
        return null;
      }
    });
    for (const f of scanned) if (f) files.push(f);
  }

  return files;
}

const warnedKeys = new Set<string>();
// Bounded: a long-running server with churning mtimes would otherwise grow
// this set forever. Clearing at worst repeats a warning.
const MAX_WARNED_KEYS = 1000;

function warnOnce(file: ScannedFile, error: unknown): void {
  // Key is relPath + the mtimeMs seen at scan time.
  const key = `${file.relPath}\0${file.mtimeMs}`;
  if (warnedKeys.has(key)) return;
  if (warnedKeys.size >= MAX_WARNED_KEYS) warnedKeys.clear();
  warnedKeys.add(key);
  console.warn(
    `[vault] skipping unreadable file ${file.relPath}: ${error instanceof Error ? error.message : String(error)}`
  );
}

export interface ReadEntryResult {
  /** null when the file vanished, or on a read/parse error. */
  entry: VaultEntry | null;
  /** Hash of the content the entry was parsed from (notes and canvases only). */
  contentHash?: string;
}

/**
 * Identity of a file's content for the re-read shortcut. SHA-1 is plenty for
 * telling apart successive versions of one file and much cheaper than SHA-256
 * on hosts without SHA extensions; it is not a security boundary here.
 */
function hashContent(content: string): string {
  // createHash, not crypto.hash: the latter needs Node >= 20.12 / 21.7.
  return createHash("sha1").update(content).digest("base64");
}

/**
 * Reads and parses one file. When `previous` was parsed from byte-identical
 * content of the same path, its entry is returned instead of parsing again
 * (parsing is deterministic, so the result is the same).
 * Errors: null entry, warned once per relPath+mtimeMs; ENOENT is silent.
 */
export async function readVaultEntryReusing(
  root: string,
  file: ScannedFile,
  previous?: ReadEntryResult
): Promise<ReadEntryResult> {
  try {
    const lower = file.relPath.toLowerCase();
    if (!lower.endsWith(".md") && !lower.endsWith(".canvas")) {
      return { entry: parseVaultEntry(file.relPath, null, file.diskPath) };
    }
    // Size is checked on the opened handle (not the scanned/probed stat) and
    // the content read from that same handle, so a file that grew past the
    // cap after the stat is still skipped. The open is confined to the real
    // vault root (no leaf symlink, no escaping parent symlink).
    const handle = await openWithinRoot(await fs.promises.realpath(path.resolve(root)), file.diskPath);
    if (!handle) {
      // A vanished file is silent (as before); anything else was refused.
      const gone = await fs.promises
        .lstat(path.join(path.resolve(root), ...file.diskPath.split("/")))
        .then(() => false, (e) => errCode(e) === "ENOENT");
      if (!gone) warnOnce(file, new Error("not within vault root"));
      return { entry: null };
    }
    let content: string;
    try {
      if ((await handle.stat()).size > MAX_SOURCE_BYTES) {
        warnOversizedOnce(file.relPath);
        return { entry: null };
      }
      content = await handle.readFile("utf8");
    } finally {
      await handle.close();
    }
    const contentHash = hashContent(content);
    if (
      previous?.entry &&
      previous.contentHash === contentHash &&
      previous.entry.relPath === file.relPath
    ) {
      return { entry: previous.entry, contentHash };
    }
    return { entry: parseVaultEntry(file.relPath, content), contentHash };
  } catch (error) {
    if (errCode(error) !== "ENOENT") warnOnce(file, error);
    return { entry: null };
  }
}

/** null when the file vanished, or on a read/parse error (warned once per relPath+mtimeMs). */
export async function readVaultEntry(
  root: string,
  file: ScannedFile
): Promise<VaultEntry | null> {
  return (await readVaultEntryReusing(root, file)).entry;
}

export async function readAllEntries(root: string): Promise<VaultEntry[]> {
  const files = await scanVaultFiles(root);
  const entries = await mapWithConcurrency(files, READ_CONCURRENCY, (f) =>
    readVaultEntry(root, f)
  );
  return entries.filter((e): e is VaultEntry => e !== null);
}
