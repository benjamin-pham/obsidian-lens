import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** SHA-1 of Git's empty tree object, used when diffing root commits. */
export const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Maximum byte size for diff/snapshot text payloads (512 KB). */
export const MAX_CONTENT_BYTES = 512 * 1024;

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BUFFER = 4 * 1024 * 1024;

const STRIPPED_GIT_ENV_VARS = new Set([
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
]);

export interface RunGitOptions {
  encoding?: "utf8" | "buffer";
  maxBuffer?: number;
  timeoutMs?: number;
}

/** Error raised when invoking `git` fails or exits non-zero. */
export class GitCommandError extends Error {
  readonly code: string | undefined;
  readonly stderr: string;
  readonly exitCode: number | null;

  constructor(
    message: string,
    options: { code?: string; stderr?: string; exitCode?: number | null } = {},
  ) {
    super(message);
    this.name = "GitCommandError";
    this.code = options.code;
    this.stderr = options.stderr ?? "";
    this.exitCode = options.exitCode ?? null;
  }
}

function buildSanitizedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  for (const key of Object.keys(env)) {
    if (STRIPPED_GIT_ENV_VARS.has(key.toUpperCase())) {
      delete env[key];
    }
  }
  return env;
}

interface ExecFileErrorLike extends Error {
  code?: string | number;
  stderr?: string | Buffer;
}

export function runGit(
  vaultDir: string,
  args: string[],
  options: { encoding: "buffer"; maxBuffer?: number; timeoutMs?: number },
): Promise<Buffer>;
export function runGit(
  vaultDir: string,
  args: string[],
  options?: { encoding?: "utf8"; maxBuffer?: number; timeoutMs?: number },
): Promise<string>;
export function runGit(
  vaultDir: string,
  args: string[],
  options?: RunGitOptions,
): Promise<string | Buffer>;
export async function runGit(
  vaultDir: string,
  args: string[],
  options: RunGitOptions = {},
): Promise<string | Buffer> {
  const encoding = options.encoding ?? "utf8";
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;

  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-c", "core.quotepath=false", "--no-pager", ...args],
      {
        cwd: vaultDir,
        env: buildSanitizedEnv(),
        encoding,
        timeout,
        maxBuffer,
        windowsHide: true,
      },
    );
    return stdout;
  } catch (err) {
    const execErr = err as ExecFileErrorLike;
    const rawCode = execErr.code;
    const exitCode = typeof rawCode === "number" ? rawCode : null;
    const code = typeof rawCode === "string" ? rawCode : undefined;
    const stderr = Buffer.isBuffer(execErr.stderr)
      ? execErr.stderr.toString("utf8")
      : (execErr.stderr ?? "");
    throw new GitCommandError(execErr.message || "Git command failed", {
      code,
      stderr,
      exitCode,
    });
  }
}

/**
 * Verify that `vaultDir` is the root of its own standalone Git repository
 * (not a subdirectory inside a parent repo). Returns `false` if not a Git
 * repo or if the `git` binary is unavailable.
 */
export async function assertVaultGitRepo(vaultDir: string): Promise<boolean> {
  try {
    const rawTopLevel = await runGit(vaultDir, ["rev-parse", "--show-toplevel"]);
    const topLevel = rawTopLevel.replace(/[\r\n]+$/, "");
    if (!topLevel) return false;

    const [realTopLevel, realVaultDir] = await Promise.all([
      fs.realpath(topLevel),
      fs.realpath(vaultDir),
    ]);

    if (process.platform === "win32") {
      return realTopLevel.toLowerCase() === realVaultDir.toLowerCase();
    }
    return realTopLevel === realVaultDir;
  } catch {
    return false;
  }
}
