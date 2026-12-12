import { lstat, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface PrivateDirPlan {
  /** Trusted directory (not permission-checked), e.g. the user state dir; created if missing. */
  base: string;
  /** Directories created under `base`, each one verified. */
  segments: string[];
}

/**
 * Where an app-owned directory lives. With an env override only the leaf is
 * created and verified (its parent is the operator's choice). By default it is
 * under the server user's state dir (`$XDG_STATE_HOME` if absolute, else
 * `~/.local/state`) and never the shared `os.tmpdir()`, where another local
 * user could pre-create it. The state dir itself is trusted (not checked); the
 * `obsidian-lens/...` chain below it is verified.
 */
export function privateDirPlan(
  override: string | undefined,
  defaults: string[],
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): PrivateDirPlan {
  if (override) {
    const abs = path.resolve(override);
    return { base: path.dirname(abs), segments: [path.basename(abs)] };
  }
  const xdg = env.XDG_STATE_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".local", "state");
  return { base, segments: ["obsidian-lens", ...defaults] };
}

export function planPath(plan: PrivateDirPlan): string {
  return path.join(plan.base, ...plan.segments);
}

export class UnsafeDirError extends Error {}

/**
 * Creates (if needed) and verifies each directory of the plan: a real
 * directory (not a symlink), owned by this process's uid, with no group/other
 * permission bits. `mkdir(..., { mode })` alone is not enough: an existing
 * directory planted by another user in a shared tmp dir keeps its owner and
 * mode. The leaf must also not contain any of `forbid` (e.g. a planted
 * `config.toml` that Codex would load).
 */
export async function ensurePrivateDir(
  plan: PrivateDirPlan,
  opts: { forbid?: string[]; uid?: number } = {},
): Promise<string> {
  const uid = opts.uid ?? process.getuid?.();
  await mkdir(plan.base, { recursive: true, mode: 0o700 });
  let dir = plan.base;
  for (const seg of plan.segments) {
    dir = path.join(dir, seg);
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    const st = await lstat(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new UnsafeDirError(`Unsafe directory (not a real directory): ${dir}`);
    if (uid !== undefined && st.uid !== uid) throw new UnsafeDirError(`Unsafe directory (wrong owner): ${dir}`);
    if ((st.mode & 0o077) !== 0) throw new UnsafeDirError(`Unsafe directory (permissions too broad): ${dir}`);
  }
  for (const name of opts.forbid ?? []) {
    const exists = await lstat(path.join(dir, name)).then(
      () => true,
      () => false,
    );
    if (exists) throw new UnsafeDirError(`Unsafe directory (contains ${name}): ${dir}`);
  }
  return dir;
}
