import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { processGlobal } from "./process-global";
import type { VaultIndex } from "./types";
import { createVaultIndexService, type VaultIndexService } from "./vault-service";

/**
 * Folder holding the vaults: each direct, real (non-symlink), non-dot
 * subfolder is one vault. The vaults are user content read at runtime, not
 * part of the app bundle: keep Turbopack from tracing them (or the whole
 * project) into the build output.
 */
export const KNOWLEDGE_ROOT = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "../knowledge");

export interface VaultInfo {
  /** Canonical vault name: the folder name, NFC-normalised (used in URLs). */
  name: string;
}

/** Thrown by getVaultIndex for a name that is not a vault. Message has no disk path. */
export class VaultNotFoundError extends Error {
  constructor() {
    super("Vault not found");
    this.name = "VaultNotFoundError";
  }
}

/** On-disk names of the vaults under `root`, read fresh on every call. */
async function readVaultNames(root: string): Promise<string[]> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(/*turbopackIgnore: true*/ root, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  }
  return entries
    // isDirectory() is false for symlinks (Dirent comes from lstat semantics).
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

export async function listVaults(root: string = KNOWLEDGE_ROOT): Promise<VaultInfo[]> {
  return (await readVaultNames(root))
    .map((entry) => ({ name: entry.normalize("NFC") }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function isPlausibleVaultName(name: string): boolean {
  return (
    typeof name === "string" &&
    name !== "" &&
    name !== "." &&
    name !== ".." &&
    !/[/\\\0]/.test(name)
  );
}

/** The on-disk entry name of vault `name` (NFC-compared), or null. */
async function findVaultEntry(name: string, root: string): Promise<string | null> {
  if (!isPlausibleVaultName(name)) return null;
  const wanted = name.normalize("NFC");
  const names = await readVaultNames(root);
  return names.find((entry) => entry.normalize("NFC") === wanted) ?? null;
}

/**
 * Absolute folder of vault `name`, or null when it is not a vault. The path
 * is built from the on-disk entry name, never from `name` itself.
 */
export async function resolveVaultDir(
  name: string,
  root: string = KNOWLEDGE_ROOT
): Promise<string | null> {
  const entry = await findVaultEntry(name, root);
  return entry === null ? null : path.join(/*turbopackIgnore: true*/ root, entry);
}

/**
 * One service per vault, keyed by `root + "\0" + onDiskName`. Kept process-wide
 * so it survives module reloads (dev HMR, vi.resetModules) and is shared with
 * the instrumentation layer, without a second watcher per vault. Because it
 * survives HMR on purpose, `next dev` keeps using the parser/entry modules the
 * services were created with: edits to them need a dev server restart.
 */
function services(): Map<string, VaultIndexService> {
  return processGlobal("obsidian-vault-services", () => new Map<string, VaultIndexService>());
}

function serviceKey(root: string, entry: string): string {
  return `${root}\0${entry}`;
}

/** Close and drop services of `root` whose vault name matches `name` (NFC). */
function dropServices(name: string, root: string): void {
  const map = services();
  const prefix = `${root}\0`;
  const wanted = name.normalize("NFC");
  for (const [key, svc] of map) {
    if (!key.startsWith(prefix)) continue;
    if (key.slice(prefix.length).normalize("NFC") !== wanted) continue;
    map.delete(key);
    svc.close();
  }
}

/**
 * The service of vault `name`, created lazily; null when it is not a vault.
 * A vault whose folder disappeared has its service closed and removed.
 */
export async function getVaultIndexService(
  name: string,
  root: string = KNOWLEDGE_ROOT
): Promise<VaultIndexService | null> {
  const entry = await findVaultEntry(name, root);
  if (entry === null) {
    if (isPlausibleVaultName(name)) dropServices(name, root);
    return null;
  }
  const map = services();
  const key = serviceKey(root, entry);
  let svc = map.get(key);
  if (!svc) {
    // During `next build` the vault is a fixed input: no watcher. Starting one
    // in a prerender worker trips cacheComponents' Date.now() guard (Node's
    // recursive watcher reads the clock) and serves no later request anyway.
    const building = process.env.NEXT_PHASE === "phase-production-build";
    svc = createVaultIndexService({
      root: path.join(/*turbopackIgnore: true*/ root, entry),
      // Canonical NFC name: on-disk folders may be NFD (macOS copies).
      vault: entry.normalize("NFC"),
      watch: !building,
    });
    map.set(key, svc);
  }
  return svc;
}

export async function getVaultIndex(
  name: string,
  root: string = KNOWLEDGE_ROOT
): Promise<VaultIndex> {
  const svc = await getVaultIndexService(name, root);
  if (!svc) throw new VaultNotFoundError();
  return svc.getVaultIndex();
}

/** Close and forget every vault service (tests/shutdown). */
export function closeAllVaultServices(): void {
  const map = services();
  const all = [...map.values()];
  map.clear();
  for (const svc of all) svc.close();
}
