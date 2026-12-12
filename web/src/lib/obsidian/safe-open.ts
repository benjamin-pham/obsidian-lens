import fs, { constants } from "node:fs";
import { readlink, realpath, stat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { isAbsolute, join, sep } from "node:path";

const SOFT_ERRORS = new Set(["ENOENT", "ELOOP", "ENOTDIR", "EACCES"]);

let beforeVerifyHook: (() => Promise<void> | void) | null = null;
// null = auto-detect (/proc/self/fd); boolean forces the branch (tests only).
let procOverride: boolean | null = null;

export function __setBeforeVerifyHookForTest(
  fn: (() => Promise<void> | void) | null,
): void {
  beforeVerifyHook = fn;
}

export function __setProcAvailableForTest(value: boolean | null): void {
  procOverride = value;
}

function isInside(realRoot: string, p: string): boolean {
  return p === realRoot || p.startsWith(realRoot + sep);
}

function hasParentSegment(relPath: string): boolean {
  return relPath.split(/[\\/]/).includes("..");
}

/**
 * Open a regular file under `realRoot` (already realpath'd) without following a
 * final symlink, then verify the opened file's real location is inside the root.
 * Returns null for anything outside/invalid; rethrows unexpected errors.
 */
export async function openWithinRoot(
  realRoot: string,
  relPath: string,
): Promise<FileHandle | null> {
  if (
    !relPath ||
    relPath.includes("\0") ||
    isAbsolute(relPath) ||
    hasParentSegment(relPath)
  ) {
    return null;
  }

  const fullPath = join(realRoot, relPath);
  let handle: FileHandle;
  try {
    // fs.promises.open (not the named export) so callers/tests can observe opens.
    handle = await fs.promises.open(
      fullPath,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
  } catch (err) {
    if (SOFT_ERRORS.has((err as NodeJS.ErrnoException).code ?? "")) return null;
    throw err;
  }

  try {
    if (beforeVerifyHook) await beforeVerifyHook();

    const useProc = procOverride ?? process.platform === "linux";
    let verified = false;
    if (useProc) {
      try {
        const actual = await readlink(`/proc/self/fd/${handle.fd}`);
        verified = isInside(realRoot, actual);
      } catch (err) {
        // /proc not mounted: fall through to the portable check.
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
        verified = await verifyByRealpath(realRoot, fullPath, handle);
      }
    } else {
      verified = await verifyByRealpath(realRoot, fullPath, handle);
    }

    if (verified && (await handle.stat()).isFile()) return handle;
  } catch (err) {
    await handle.close().catch(() => {});
    if (SOFT_ERRORS.has((err as NodeJS.ErrnoException).code ?? "")) return null;
    throw err;
  }
  await handle.close().catch(() => {});
  return null;
}

async function verifyByRealpath(
  realRoot: string,
  fullPath: string,
  handle: FileHandle,
): Promise<boolean> {
  const real = await realpath(fullPath);
  if (!isInside(realRoot, real)) return false;
  const [a, b] = await Promise.all([
    handle.stat({ bigint: true }),
    stat(real, { bigint: true }),
  ]);
  // On Windows, stat(path) reports dev = 0n while fstat(handle) reports the
  // volume serial number. realpath() + isInside() already binds the path to
  // the vault root's volume, so compare the 64-bit NTFS file ID (ino).
  if (process.platform === "win32") return a.ino !== BigInt(0) && a.ino === b.ino;
  return a.dev === b.dev && a.ino === b.ino;
}
