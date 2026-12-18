import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  EMPTY_TREE_SHA,
  GitCommandError,
  MAX_CONTENT_BYTES,
  assertVaultGitRepo,
  runGit,
} from "@/lib/git/runner";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function initGitRepo(dir: string): Promise<void> {
  await execFileAsync("git", ["init"], { cwd: dir, windowsHide: true });
  await execFileAsync("git", ["config", "user.name", "Test User"], { cwd: dir, windowsHide: true });
  await execFileAsync("git", ["config", "user.email", "test@example.com"], {
    cwd: dir,
    windowsHide: true,
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("git runner constants", () => {
  it("exports EMPTY_TREE_SHA and MAX_CONTENT_BYTES", () => {
    expect(EMPTY_TREE_SHA).toBe("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    expect(MAX_CONTENT_BYTES).toBe(512 * 1024);
  });
});

describe("assertVaultGitRepo", () => {
  it("returns true for a temp directory initialized with git init", async () => {
    const repoDir = await makeTempDir("git-runner-repo-");
    await initGitRepo(repoDir);

    expect(await assertVaultGitRepo(repoDir)).toBe(true);
  });

  it("returns false for a non-git subdirectory inside a parent git repo", async () => {
    const parentRepo = await makeTempDir("git-runner-parent-");
    await initGitRepo(parentRepo);
    const subDir = path.join(parentRepo, "vault-subdir");
    await fs.mkdir(subDir, { recursive: true });

    expect(await assertVaultGitRepo(subDir)).toBe(false);
  });

  it("returns false for a temp directory outside any git repo", async () => {
    const plainDir = await makeTempDir("git-runner-plain-");

    expect(await assertVaultGitRepo(plainDir)).toBe(false);
  });

  it("does not return true for a non-git dir when ambient process.env.GIT_DIR points to another repo", async () => {
    const otherRepo = await makeTempDir("git-runner-other-");
    await initGitRepo(otherRepo);
    const plainDir = await makeTempDir("git-runner-no-git-");

    const prevGitDir = process.env.GIT_DIR;
    const prevWorkTree = process.env.GIT_WORK_TREE;
    process.env.GIT_DIR = path.join(otherRepo, ".git");
    process.env.GIT_WORK_TREE = otherRepo;

    try {
      expect(await assertVaultGitRepo(plainDir)).toBe(false);
    } finally {
      if (prevGitDir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = prevGitDir;
      if (prevWorkTree === undefined) delete process.env.GIT_WORK_TREE;
      else process.env.GIT_WORK_TREE = prevWorkTree;
    }
  });

  it("returns false when git binary is unavailable (ENOENT)", async () => {
    const repoDir = await makeTempDir("git-runner-enoent-");
    await initGitRepo(repoDir);

    const prevPath = process.env.PATH;
    const prevPathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
    const origVal = prevPathKey ? process.env[prevPathKey] : prevPath;
    if (prevPathKey) {
      process.env[prevPathKey] = "";
    } else {
      process.env.PATH = "";
    }

    try {
      expect(await assertVaultGitRepo(repoDir)).toBe(false);
    } finally {
      if (prevPathKey) {
        if (origVal === undefined) delete process.env[prevPathKey];
        else process.env[prevPathKey] = origVal;
      } else if (prevPath === undefined) {
        delete process.env.PATH;
      } else {
        process.env.PATH = prevPath;
      }
    }
  });
});

describe("runGit", () => {
  it("runs git commands with UTF-8 paths unquoted and supports buffer encoding", async () => {
    const repoDir = await makeTempDir("git-runner-utf8-");
    await initGitRepo(repoDir);
    const notePath = path.join(repoDir, "Tiếng Việt.md");
    await fs.writeFile(notePath, "# Xin chào\n", "utf8");
    await execFileAsync("git", ["add", "--", "Tiếng Việt.md"], { cwd: repoDir, windowsHide: true });
    await execFileAsync("git", ["commit", "-m", "Add note"], { cwd: repoDir, windowsHide: true });

    const out = await runGit(repoDir, ["ls-files"]);
    expect(typeof out).toBe("string");
    expect((out as string).trim()).toBe("Tiếng Việt.md");

    const buf = await runGit(repoDir, ["cat-file", "-p", "HEAD:Tiếng Việt.md"], {
      encoding: "buffer",
    });
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect((buf as Buffer).toString("utf8")).toBe("# Xin chào\n");
  });

  it("throws GitCommandError with code, stderr, and exitCode on git failure", async () => {
    const repoDir = await makeTempDir("git-runner-err-");
    await initGitRepo(repoDir);

    let caught: unknown;
    try {
      await runGit(repoDir, ["rev-parse", "--verify", "deadbeef"]);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GitCommandError);
    const gitErr = caught as GitCommandError;
    expect(gitErr.exitCode).not.toBe(0);
    expect(typeof gitErr.stderr).toBe("string");
  });

  it("strips all ambient GIT_* env vars such as GIT_CONFIG_PARAMETERS and GIT_CEILING_DIRECTORIES", async () => {
    const parentDir = await makeTempDir("git-runner-strip-");
    const repoDir = path.join(parentDir, "repo");
    await fs.mkdir(repoDir, { recursive: true });
    await initGitRepo(repoDir);

    const prevParams = process.env.GIT_CONFIG_PARAMETERS;
    const prevCount = process.env.GIT_CONFIG_COUNT;
    const prevKey = process.env.GIT_CONFIG_KEY_0;
    const prevVal = process.env.GIT_CONFIG_VALUE_0;
    const prevCeiling = process.env.GIT_CEILING_DIRECTORIES;

    process.env.GIT_CONFIG_PARAMETERS = "'user.name'='AmbientOverride'";
    process.env.GIT_CONFIG_COUNT = "1";
    process.env.GIT_CONFIG_KEY_0 = "user.name";
    process.env.GIT_CONFIG_VALUE_0 = "AmbientOverride";
    process.env.GIT_CEILING_DIRECTORIES = parentDir;

    try {
      const userName = await runGit(repoDir, ["config", "--get", "user.name"]);
      expect(userName.trim()).toBe("Test User");
      expect(await assertVaultGitRepo(repoDir)).toBe(true);
    } finally {
      if (prevParams === undefined) delete process.env.GIT_CONFIG_PARAMETERS;
      else process.env.GIT_CONFIG_PARAMETERS = prevParams;
      if (prevCount === undefined) delete process.env.GIT_CONFIG_COUNT;
      else process.env.GIT_CONFIG_COUNT = prevCount;
      if (prevKey === undefined) delete process.env.GIT_CONFIG_KEY_0;
      else process.env.GIT_CONFIG_KEY_0 = prevKey;
      if (prevVal === undefined) delete process.env.GIT_CONFIG_VALUE_0;
      else process.env.GIT_CONFIG_VALUE_0 = prevVal;
      if (prevCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
      else process.env.GIT_CEILING_DIRECTORIES = prevCeiling;
    }
  });
});
