import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GitNotFoundError,
  GitNotRepoError,
  getCommitDetail,
  getFileAtCommit,
  getFileDiff,
  getRepoStatus,
  listCommits,
} from "@/lib/git/history";
import { EMPTY_TREE_SHA, MAX_CONTENT_BYTES } from "@/lib/git/runner";
import { GitValidationError } from "@/lib/git/validate";

const execFileAsync = promisify(execFile);

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function git(cwd: string, args: string[], envOverrides?: Record<string, string>): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    env: { ...process.env, ...envOverrides },
    windowsHide: true,
  });
  return stdout.trim();
}

async function writeRepoFile(repoDir: string, relPath: string, content: string | Buffer): Promise<void> {
  const fullPath = path.join(repoDir, ...relPath.split("/"));
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content);
}

async function initGitRepo(dir: string): Promise<void> {
  await git(dir, ["init"]);
  await git(dir, ["config", "user.name", "Vault Author"]);
  await git(dir, ["config", "user.email", "author@example.com"]);
}

interface FixtureRepo {
  dir: string;
  commit1: string;
  commit2: string;
  commit3: string;
  commit4: string;
  commit5: string;
  branch: string;
}

async function createFixtureRepo(): Promise<FixtureRepo> {
  const dir = await makeTempDir("git-history-fixture-");
  await initGitRepo(dir);

  // Commit 1 (root): adds welcome.md and Tiếng Việt.md
  await writeRepoFile(dir, "welcome.md", "# Welcome\n\nLine 1\nLine 2\n");
  await writeRepoFile(dir, "Tiếng Việt.md", "# Xin chào\n\nNội dung tiếng Việt\n");
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", "Initial vault notes"], {
    GIT_AUTHOR_DATE: "2026-01-01T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T10:00:00Z",
  });
  const commit1 = await git(dir, ["rev-parse", "HEAD"]);

  // Commit 2: modifies ONLY .obsidian/workspace.json (dotfile-only commit)
  await writeRepoFile(dir, ".obsidian/workspace.json", '{"main":{"id":"1"}}\n');
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", "Update obsidian workspace state"], {
    GIT_AUTHOR_DATE: "2026-01-02T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-02T10:00:00Z",
  });
  const commit2 = await git(dir, ["rev-parse", "HEAD"]);

  // Commit 3: modifies welcome.md AND .obsidian/app.json (mixed commit)
  await writeRepoFile(dir, "welcome.md", "# Welcome\n\nLine 1\nLine 2 edited\nLine 3\n");
  await writeRepoFile(dir, ".obsidian/app.json", '{"vimMode":true}\n');
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", "Edit welcome note and app config"], {
    GIT_AUTHOR_DATE: "2026-01-03T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-03T10:00:00Z",
  });
  const commit3 = await git(dir, ["rev-parse", "HEAD"]);

  // Commit 4: renames welcome.md -> docs/intro.md with edits
  await writeRepoFile(
    dir,
    "docs/intro.md",
    "# Welcome\n\nLine 1\nLine 2 edited\nLine 3\nLine 4 in docs\n",
  );
  await fs.rm(path.join(dir, "welcome.md"));
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", "Move welcome into docs/intro"], {
    GIT_AUTHOR_DATE: "2026-01-04T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-04T10:00:00Z",
  });
  const commit4 = await git(dir, ["rev-parse", "HEAD"]);

  // Commit 5: adds binary file image.bin (with NUL bytes) and deletes Tiếng Việt.md
  await writeRepoFile(dir, "image.bin", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03]));
  await fs.rm(path.join(dir, "Tiếng Việt.md"));
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", "Add binary asset and remove old note"], {
    GIT_AUTHOR_DATE: "2026-01-05T10:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-05T10:00:00Z",
  });
  const commit5 = await git(dir, ["rev-parse", "HEAD"]);
  const branch = await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);

  return { dir, commit1, commit2, commit3, commit4, commit5, branch };
}

afterAll(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("git history service", () => {
  let repo: FixtureRepo;
  let plainDir: string;
  let emptyRepoDir: string;

  beforeAll(async () => {
    repo = await createFixtureRepo();
    plainDir = await makeTempDir("git-history-plain-");
    emptyRepoDir = await makeTempDir("git-history-empty-");
    await initGitRepo(emptyRepoDir);
  });

  describe("getRepoStatus", () => {
    it("returns isGitRepo: false for non-git directory", async () => {
      expect(await getRepoStatus(plainDir)).toEqual({
        isGitRepo: false,
        hasCommits: false,
      });
    });

    it("returns isGitRepo: true and hasCommits: false for fresh git init directory", async () => {
      expect(await getRepoStatus(emptyRepoDir)).toEqual({
        isGitRepo: true,
        hasCommits: false,
      });
    });

    it("returns headSha and branch for populated repository", async () => {
      expect(await getRepoStatus(repo.dir)).toEqual({
        isGitRepo: true,
        hasCommits: true,
        headSha: repo.commit5,
        branch: repo.branch,
      });
    });
  });

  describe("repo and input guards", () => {
    it("throws GitNotRepoError for non-git directories", async () => {
      await expect(listCommits(plainDir)).rejects.toBeInstanceOf(GitNotRepoError);
      await expect(getCommitDetail(plainDir, repo.commit1)).rejects.toBeInstanceOf(GitNotRepoError);
      await expect(
        getFileDiff(plainDir, { filePath: "welcome.md", toSha: repo.commit1 }),
      ).rejects.toBeInstanceOf(GitNotRepoError);
      await expect(getFileAtCommit(plainDir, repo.commit1, "welcome.md")).rejects.toBeInstanceOf(
        GitNotRepoError,
      );
    });

    it("propagates GitValidationError for invalid refs and hidden dotfile paths", async () => {
      await expect(listCommits(repo.dir, { filePath: ".obsidian/app.json" })).rejects.toBeInstanceOf(
        GitValidationError,
      );
      await expect(getCommitDetail(repo.dir, "HEAD~1")).rejects.toBeInstanceOf(GitValidationError);
      await expect(
        getFileDiff(repo.dir, { filePath: ".obsidian/workspace.json", toSha: repo.commit2 }),
      ).rejects.toBeInstanceOf(GitValidationError);
      await expect(
        getFileAtCommit(repo.dir, repo.commit2, ".obsidian/workspace.json"),
      ).rejects.toBeInstanceOf(GitValidationError);
    });
  });

  describe("listCommits", () => {
    it("excludes dotfile-only commits in vault-wide mode and paginates with hasMore", async () => {
      const all = await listCommits(repo.dir);
      expect(all.hasMore).toBe(false);
      expect(all.commits.map((c) => c.sha)).toEqual([
        repo.commit5,
        repo.commit4,
        repo.commit3,
        repo.commit1,
      ]);
      expect(all.commits.map((c) => c.sha)).not.toContain(repo.commit2);

      const page1 = await listCommits(repo.dir, { limit: 2, skip: 0 });
      expect(page1.hasMore).toBe(true);
      expect(page1.commits.map((c) => c.sha)).toEqual([repo.commit5, repo.commit4]);

      const page2 = await listCommits(repo.dir, { limit: 2, skip: 2 });
      expect(page2.hasMore).toBe(false);
      expect(page2.commits.map((c) => c.sha)).toEqual([repo.commit3, repo.commit1]);
    });

    it("filters commit messages case-insensitively with query", async () => {
      const res = await listCommits(repo.dir, { query: "WELCOME" });
      expect(res.hasMore).toBe(false);
      expect(res.commits.map((c) => c.sha)).toEqual([repo.commit4, repo.commit3]);
    });

    it("follows renames in per-file mode and records filePathAtCommit", async () => {
      const res = await listCommits(repo.dir, { filePath: "docs/intro.md" });
      expect(res.hasMore).toBe(false);
      expect(res.commits.map((c) => c.sha)).toEqual([repo.commit4, repo.commit3, repo.commit1]);
      expect(res.commits.map((c) => c.filePathAtCommit)).toEqual([
        "docs/intro.md",
        "welcome.md",
        "welcome.md",
      ]);
    });

    it("handles non-ASCII UTF-8 file paths and empty repositories", async () => {
      const utf8Res = await listCommits(repo.dir, { filePath: "Tiếng Việt.md" });
      expect(utf8Res.commits.map((c) => c.sha)).toEqual([repo.commit5, repo.commit1]);
      expect(utf8Res.commits.map((c) => c.filePathAtCommit)).toEqual([
        "Tiếng Việt.md",
        "Tiếng Việt.md",
      ]);

      expect(await listCommits(emptyRepoDir)).toEqual({ commits: [], hasMore: false });
    });

    it("omits commits whose followed filePathAtCommit is inside a hidden dot-directory", async () => {
      const trashDir = await makeTempDir("git-history-trash-");
      await initGitRepo(trashDir);

      await writeRepoFile(trashDir, ".trash/note.md", "# Restored Note\n");
      await git(trashDir, ["add", "-A"]);
      await git(trashDir, ["commit", "-m", "Create note in trash"]);
      const trashCommit = await git(trashDir, ["rev-parse", "HEAD"]);

      await writeRepoFile(trashDir, "note.md", "# Restored Note\n\nRestored.\n");
      await fs.rm(path.join(trashDir, ".trash/note.md"));
      await git(trashDir, ["add", "-A"]);
      await git(trashDir, ["commit", "-m", "Restore note from trash"]);
      const restoreCommit = await git(trashDir, ["rev-parse", "HEAD"]);

      const res = await listCommits(trashDir, { filePath: "note.md" });
      expect(res.hasMore).toBe(false);
      expect(res.commits.map((c) => c.sha)).toEqual([restoreCommit]);
      expect(res.commits.map((c) => c.sha)).not.toContain(trashCommit);
      expect(res.commits[0]?.filePathAtCommit).toBe("note.md");
    });
  });

  describe("getCommitDetail", () => {
    it("includes visible files and excludes dotfiles for a single commit", async () => {
      const detail = await getCommitDetail(repo.dir, repo.commit3);
      expect(detail.commit.sha).toBe(repo.commit3);
      expect(detail.commit.parentShas).toEqual([repo.commit2]);
      expect(detail.commit.subject).toBe("Edit welcome note and app config");
      expect(detail.files).toEqual([
        {
          path: "welcome.md",
          status: "M",
          additions: 2,
          deletions: 1,
          isBinary: false,
        },
      ]);
    });

    it("parses renamed files with oldPath and numstat counts", async () => {
      const detail = await getCommitDetail(repo.dir, repo.commit4);
      expect(detail.files).toEqual([
        {
          path: "docs/intro.md",
          oldPath: "welcome.md",
          status: "R",
          additions: 1,
          deletions: 0,
          isBinary: false,
        },
      ]);
    });

    it("supports root commit detail", async () => {
      const detail = await getCommitDetail(repo.dir, repo.commit1);
      expect(detail.commit.parentShas).toEqual([]);
      expect(detail.files.map((f) => f.path).sort()).toEqual(["Tiếng Việt.md", "welcome.md"]);
    });

    it("supports commit range A <-> B and excludes dotfiles", async () => {
      const detail = await getCommitDetail(repo.dir, repo.commit5, repo.commit1);
      expect(detail.commit.sha).toBe(repo.commit5);

      const paths = detail.files.map((f) => f.path).sort();
      expect(paths).toEqual(["Tiếng Việt.md", "docs/intro.md", "image.bin", "welcome.md"].sort());
      expect(paths.some((p) => p.startsWith(".obsidian"))).toBe(false);

      const binFile = detail.files.find((f) => f.path === "image.bin");
      expect(binFile).toEqual({
        path: "image.bin",
        status: "A",
        additions: null,
        deletions: null,
        isBinary: true,
      });
    });

    it("throws GitNotFoundError for unknown commit sha or unborn HEAD", async () => {
      await expect(
        getCommitDetail(repo.dir, "0000000000000000000000000000000000000000"),
      ).rejects.toBeInstanceOf(GitNotFoundError);
      await expect(getCommitDetail(emptyRepoDir, "HEAD")).rejects.toBeInstanceOf(GitNotFoundError);
      await expect(
        getFileDiff(emptyRepoDir, { filePath: "note.md", toSha: "HEAD" }),
      ).rejects.toBeInstanceOf(GitNotFoundError);
      await expect(
        getFileAtCommit(emptyRepoDir, "HEAD", "note.md"),
      ).rejects.toBeInstanceOf(GitNotFoundError);
    });
  });

  describe("getFileDiff", () => {
    it("diffs a root commit against EMPTY_TREE_SHA when fromSha is omitted", async () => {
      const diff = await getFileDiff(repo.dir, {
        filePath: "welcome.md",
        toSha: repo.commit1,
      });
      expect(diff.fromSha).toBe(EMPTY_TREE_SHA);
      expect(diff.toSha).toBe(repo.commit1);
      expect(diff.isBinary).toBe(false);
      expect(diff.tooLarge).toBe(false);
      expect(diff.additions).toBe(4);
      expect(diff.deletions).toBe(0);
      expect(diff.hunks.length).toBeGreaterThan(0);
    });

    it("diffs a commit against HEAD", async () => {
      const diff = await getFileDiff(repo.dir, {
        filePath: "docs/intro.md",
        fromSha: repo.commit4,
        toSha: "HEAD",
      });
      expect(diff.fromSha).toBe(repo.commit4);
      expect(diff.toSha).toBe("HEAD");
      expect(diff.additions).toBe(0);
      expect(diff.deletions).toBe(0);
      expect(diff.hunks).toEqual([]);
    });

    it("diffs arbitrary range A <-> B", async () => {
      const diff = await getFileDiff(repo.dir, {
        filePath: "welcome.md",
        fromSha: repo.commit1,
        toSha: repo.commit3,
      });
      expect(diff.additions).toBe(2);
      expect(diff.deletions).toBe(1);
      expect(diff.hunks).toHaveLength(1);
    });

    it("diffs renamed file across oldFilePath and filePath", async () => {
      const diff = await getFileDiff(repo.dir, {
        filePath: "docs/intro.md",
        oldFilePath: "welcome.md",
        fromSha: repo.commit3,
        toSha: repo.commit4,
      });
      expect(diff.oldFilePath).toBe("welcome.md");
      expect(diff.filePath).toBe("docs/intro.md");
      expect(diff.isBinary).toBe(false);
      expect(diff.additions).toBe(1);
      expect(diff.deletions).toBe(0);
    });

    it("detects binary file diff", async () => {
      const diff = await getFileDiff(repo.dir, {
        filePath: "image.bin",
        toSha: repo.commit5,
      });
      expect(diff.isBinary).toBe(true);
      expect(diff.tooLarge).toBe(false);
      expect(diff.hunks).toEqual([]);
    });

    it("marks diff as tooLarge when exceeding MAX_CONTENT_BYTES and maps missing refs", async () => {
      const largeDir = await makeTempDir("git-history-largediff-");
      await initGitRepo(largeDir);
      const bigLines = Array.from({ length: 60_000 }, (_, idx) => `line-${idx}-123456`).join("\n");
      await writeRepoFile(largeDir, "big.md", `${bigLines}\n`);
      await git(largeDir, ["add", "-A"]);
      await git(largeDir, ["commit", "-m", "Add big file"]);
      const sha = await git(largeDir, ["rev-parse", "HEAD"]);

      const diff = await getFileDiff(largeDir, { filePath: "big.md", toSha: sha });
      expect(diff.tooLarge).toBe(true);
      expect(diff.hunks).toEqual([]);

      await expect(
        getFileDiff(repo.dir, {
          filePath: "welcome.md",
          toSha: "0000000000000000000000000000000000000000",
        }),
      ).rejects.toBeInstanceOf(GitNotFoundError);
    });
  });

  describe("getFileAtCommit", () => {
    it("returns text snapshot for welcome.md at commit 1", async () => {
      const snap = await getFileAtCommit(repo.dir, repo.commit1, "welcome.md");
      expect(snap).toEqual({
        kind: "text",
        sha: repo.commit1,
        filePath: "welcome.md",
        content: "# Welcome\n\nLine 1\nLine 2\n",
        sizeBytes: Buffer.byteLength("# Welcome\n\nLine 1\nLine 2\n", "utf8"),
      });

      const utf8Snap = await getFileAtCommit(repo.dir, repo.commit1, "Tiếng Việt.md");
      expect(utf8Snap).toEqual({
        kind: "text",
        sha: repo.commit1,
        filePath: "Tiếng Việt.md",
        content: "# Xin chào\n\nNội dung tiếng Việt\n",
        sizeBytes: Buffer.byteLength("# Xin chào\n\nNội dung tiếng Việt\n", "utf8"),
      });
    });

    it("returns binary snapshot for image.bin", async () => {
      const snap = await getFileAtCommit(repo.dir, repo.commit5, "image.bin");
      expect(snap).toEqual({
        kind: "binary",
        sha: repo.commit5,
        filePath: "image.bin",
        sizeBytes: 8,
      });
    });

    it("throws GitNotFoundError for missing file, directory/tree path, or missing commit", async () => {
      await expect(
        getFileAtCommit(repo.dir, repo.commit1, "does-not-exist.md"),
      ).rejects.toBeInstanceOf(GitNotFoundError);
      await expect(
        getFileAtCommit(repo.dir, repo.commit4, "docs"),
      ).rejects.toBeInstanceOf(GitNotFoundError);
      await expect(
        getFileAtCommit(
          repo.dir,
          "0000000000000000000000000000000000000000",
          "welcome.md",
        ),
      ).rejects.toBeInstanceOf(GitNotFoundError);
    });

    it("returns too-large when file exceeds MAX_CONTENT_BYTES", async () => {
      const largeDir = await makeTempDir("git-history-large-");
      await initGitRepo(largeDir);
      const bigSize = MAX_CONTENT_BYTES + 1024;
      await writeRepoFile(largeDir, "huge.md", "a".repeat(bigSize));
      await git(largeDir, ["add", "-A"]);
      await git(largeDir, ["commit", "-m", "Add huge file"]);
      const sha = await git(largeDir, ["rev-parse", "HEAD"]);

      const snap = await getFileAtCommit(largeDir, sha, "huge.md");
      expect(snap).toEqual({
        kind: "too-large",
        sha,
        filePath: "huge.md",
        sizeBytes: bigSize,
      });
    });
  });
});
