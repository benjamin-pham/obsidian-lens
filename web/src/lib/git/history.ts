import { parseUnifiedDiff } from "@/lib/git/diff-parser";
import {
  EMPTY_TREE_SHA,
  GitCommandError,
  MAX_CONTENT_BYTES,
  assertVaultGitRepo,
  runGit,
} from "@/lib/git/runner";
import type {
  GitChangedFile,
  GitCommitDetail,
  GitCommitSummary,
  GitFileDiff,
  GitFileSnapshot,
  GitFileStatus,
  GitRepoStatus,
} from "@/lib/git/types";
import { isHiddenGitPath, normalizeGitPath, validateRef } from "@/lib/git/validate";

const DEFAULT_COMMIT_LIMIT = 30;
const MAX_COMMIT_LIMIT = 100;
const BINARY_SNIFF_BYTES = 8192;

const NOT_FOUND_STDERR_RE =
  /bad object|bad default revision|does not have any commits yet|unknown revision|not a valid object|invalid object name|does not exist in|exists on disk, but not in|bad file|path .* not in/i;
const UNBORN_HEAD_STDERR_RE = /does not have any commits yet/i;

/** Thrown when a requested vault directory is not a standalone Git repository. */
export class GitNotRepoError extends Error {
  constructor(message = "Vault is not a Git repository") {
    super(message);
    this.name = "GitNotRepoError";
  }
}

/** Thrown when a requested Git commit, ref, or file snapshot does not exist. */
export class GitNotFoundError extends Error {
  constructor(message = "Git object not found") {
    super(message);
    this.name = "GitNotFoundError";
  }
}

async function requireVaultGitRepo(vaultDir: string): Promise<void> {
  if (!(await assertVaultGitRepo(vaultDir))) {
    throw new GitNotRepoError();
  }
}

function rethrowNotFound(err: unknown, fallbackMessage: string): never {
  if (err instanceof GitCommandError && NOT_FOUND_STDERR_RE.test(err.stderr)) {
    throw new GitNotFoundError(fallbackMessage);
  }
  throw err;
}

function parseParentShas(rawParents: string): string[] {
  return rawParents ? rawParents.split(" ").filter(Boolean) : [];
}

function clampLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_COMMIT_LIMIT;
  }
  return Math.min(MAX_COMMIT_LIMIT, Math.max(1, Math.floor(limit)));
}

function clampSkip(skip?: number): number {
  if (skip === undefined || !Number.isFinite(skip)) {
    return 0;
  }
  return Math.max(0, Math.floor(skip));
}

/** Return repository status (git presence, HEAD SHA, and current branch) without throwing on non-git dirs. */
export async function getRepoStatus(vaultDir: string): Promise<GitRepoStatus> {
  if (!(await assertVaultGitRepo(vaultDir))) {
    return { isGitRepo: false, hasCommits: false };
  }

  let headSha: string;
  try {
    headSha = (await runGit(vaultDir, ["rev-parse", "--verify", "HEAD"])).trim();
  } catch {
    return { isGitRepo: true, hasCommits: false };
  }

  if (!headSha) {
    return { isGitRepo: true, hasCommits: false };
  }

  let branch: string | undefined;
  try {
    const rawBranch = (await runGit(vaultDir, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    if (rawBranch && rawBranch !== "HEAD") {
      branch = rawBranch;
    }
  } catch {
    branch = undefined;
  }

  return {
    isGitRepo: true,
    hasCommits: true,
    headSha,
    ...(branch ? { branch } : {}),
  };
}

/** List commit summaries either vault-wide (excluding dotfile-only commits) or following a single file. */
export async function listCommits(
  vaultDir: string,
  options?: { filePath?: string; limit?: number; skip?: number; query?: string },
): Promise<{ commits: GitCommitSummary[]; hasMore: boolean }> {
  await requireVaultGitRepo(vaultDir);

  const normalizedFilePath =
    options?.filePath !== undefined ? normalizeGitPath(options.filePath) : undefined;
  const limit = clampLimit(options?.limit);
  const skip = clampSkip(options?.skip);
  const trimmedQuery = options?.query?.trim();

  const args = [
    "log",
    "-n",
    String(limit + 1),
    `--skip=${skip}`,
    "--format=%x1e%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%aI",
  ];

  if (trimmedQuery) {
    args.push("--fixed-strings", "--regexp-ignore-case", `--grep=${trimmedQuery}`);
  }

  if (normalizedFilePath !== undefined) {
    args.push("--follow", "--name-only", "--", normalizedFilePath);
  } else {
    args.push("--", ".", ":(exclude).*", ":(exclude)*/.*");
  }

  let rawOutput: string;
  try {
    rawOutput = await runGit(vaultDir, args);
  } catch (err) {
    if (err instanceof GitCommandError && UNBORN_HEAD_STDERR_RE.test(err.stderr)) {
      return { commits: [], hasMore: false };
    }
    throw err;
  }

  const records = rawOutput.split("\x1e").filter((chunk) => chunk.length > 0);
  const parsedCommits: GitCommitSummary[] = [];

  for (const record of records) {
    const lines = record.split(/\r?\n/);
    const [sha, shortSha, rawParents, subject, authorName, authorDate] = lines[0].split("\x1f");
    const summary: GitCommitSummary = {
      sha,
      shortSha,
      parentShas: parseParentShas(rawParents),
      subject,
      authorName,
      authorDate,
    };

    if (normalizedFilePath !== undefined) {
      const filePathAtCommit = lines
        .slice(1)
        .map((line) => line.trim())
        .find((line) => line.length > 0);
      if (filePathAtCommit) {
        if (isHiddenGitPath(filePathAtCommit)) {
          continue;
        }
        summary.filePathAtCommit = filePathAtCommit;
      }
    }

    parsedCommits.push(summary);
  }

  const hasMore = parsedCommits.length > limit;
  const commits = hasMore ? parsedCommits.slice(0, limit) : parsedCommits;

  return { commits, hasMore };
}

interface NumstatEntry {
  path: string;
  oldPath?: string;
  additions: number | null;
  deletions: number | null;
  isBinary: boolean;
}

function parseNumstatZ(raw: string): NumstatEntry[] {
  if (!raw) return [];
  const tokens = raw.split("\0");
  const entries: NumstatEntry[] = [];
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (!token) {
      i += 1;
      continue;
    }

    const firstTab = token.indexOf("\t");
    const secondTab = firstTab === -1 ? -1 : token.indexOf("\t", firstTab + 1);
    if (firstTab === -1 || secondTab === -1) {
      i += 1;
      continue;
    }

    const addStr = token.slice(0, firstTab);
    const delStr = token.slice(firstTab + 1, secondTab);
    const inlinePath = token.slice(secondTab + 1);

    const isBinary = addStr === "-" || delStr === "-";
    const additions = isBinary ? null : Number(addStr);
    const deletions = isBinary ? null : Number(delStr);

    if (inlinePath === "") {
      // Rename/copy format under --numstat -z: "<add>\t<del>\t\0<oldPath>\0<newPath>\0"
      const oldPath = tokens[i + 1] ?? "";
      const newPath = tokens[i + 2] ?? "";
      entries.push({ path: newPath, oldPath, additions, deletions, isBinary });
      i += 3;
    } else {
      entries.push({ path: inlinePath, additions, deletions, isBinary });
      i += 1;
    }
  }

  return entries;
}

interface NameStatusEntry {
  status: GitFileStatus;
  path: string;
  oldPath?: string;
}

function normalizeGitStatus(rawStatus: string): GitFileStatus {
  const code = rawStatus.charAt(0);
  if (code === "A" || code === "M" || code === "D" || code === "R" || code === "C") {
    return code;
  }
  return "M";
}

function parseNameStatusZ(raw: string): NameStatusEntry[] {
  if (!raw) return [];
  const tokens = raw.split("\0");
  const entries: NameStatusEntry[] = [];
  let i = 0;

  while (i < tokens.length) {
    const rawStatus = tokens[i];
    if (!rawStatus) {
      i += 1;
      continue;
    }

    const code = rawStatus.charAt(0);
    if (code === "R" || code === "C") {
      const oldPath = tokens[i + 1] ?? "";
      const newPath = tokens[i + 2] ?? "";
      entries.push({
        status: normalizeGitStatus(rawStatus),
        path: newPath,
        oldPath,
      });
      i += 3;
    } else {
      const filePath = tokens[i + 1] ?? "";
      entries.push({
        status: normalizeGitStatus(rawStatus),
        path: filePath,
      });
      i += 2;
    }
  }

  return entries;
}

function numstatKey(filePath: string, oldPath?: string): string {
  return oldPath !== undefined ? `${oldPath}\0${filePath}` : filePath;
}

/** Return commit metadata and non-hidden changed files for a commit or `fromSha..sha` range. */
export async function getCommitDetail(
  vaultDir: string,
  sha: string,
  fromSha?: string,
): Promise<{ commit: GitCommitDetail; files: GitChangedFile[] }> {
  await requireVaultGitRepo(vaultDir);

  const validSha = validateRef(sha);
  const validFromSha = fromSha !== undefined ? validateRef(fromSha) : undefined;

  let rawShow: string;
  try {
    rawShow = await runGit(vaultDir, [
      "show",
      "-s",
      "--format=%H%x1f%h%x1f%P%x1f%s%x1f%b%x1f%an%x1f%aI",
      validSha,
    ]);
  } catch (err) {
    rethrowNotFound(err, `Commit not found: ${validSha}`);
  }

  const [fullSha, shortSha, rawParents, subject, rawBody, authorName, authorDate] =
    rawShow.split("\x1f");
  if (!fullSha) {
    throw new GitNotFoundError(`Commit not found: ${validSha}`);
  }

  const commit: GitCommitDetail = {
    sha: fullSha,
    shortSha,
    parentShas: parseParentShas(rawParents),
    subject,
    body: (rawBody ?? "").replace(/[\r\n]+$/, ""),
    authorName,
    authorDate: (authorDate ?? "").trim(),
  };

  const baseDiffArgs =
    validFromSha !== undefined
      ? ["diff", "-M", validFromSha, validSha]
      : ["diff-tree", "--no-commit-id", "-r", "--root", "-M", "-m", "--first-parent", validSha];

  let rawNumstat: string;
  let rawNameStatus: string;
  try {
    [rawNumstat, rawNameStatus] = await Promise.all([
      runGit(vaultDir, [...baseDiffArgs, "--numstat", "-z"]),
      runGit(vaultDir, [...baseDiffArgs, "--name-status", "-z"]),
    ]);
  } catch (err) {
    rethrowNotFound(err, `Commit not found: ${validFromSha ?? validSha}`);
  }

  const numstatByKey = new Map<string, NumstatEntry>();
  for (const entry of parseNumstatZ(rawNumstat)) {
    numstatByKey.set(numstatKey(entry.path, entry.oldPath), entry);
  }

  const files: GitChangedFile[] = [];
  for (const statusEntry of parseNameStatusZ(rawNameStatus)) {
    if (
      isHiddenGitPath(statusEntry.path) ||
      (statusEntry.oldPath !== undefined && isHiddenGitPath(statusEntry.oldPath))
    ) {
      continue;
    }

    const stat =
      numstatByKey.get(numstatKey(statusEntry.path, statusEntry.oldPath)) ??
      numstatByKey.get(statusEntry.path);

    const changedFile: GitChangedFile = {
      path: statusEntry.path,
      status: statusEntry.status,
      additions: stat ? stat.additions : null,
      deletions: stat ? stat.deletions : null,
      isBinary: stat ? stat.isBinary : false,
    };
    if (statusEntry.oldPath !== undefined) {
      changedFile.oldPath = statusEntry.oldPath;
    }
    files.push(changedFile);
  }

  return { commit, files };
}

async function gitObjectExists(vaultDir: string, spec: string): Promise<boolean> {
  try {
    await runGit(vaultDir, ["cat-file", "-e", spec]);
    return true;
  } catch {
    return false;
  }
}

/** Compute a structured unified diff for a file between `fromSha` (or parent/empty tree) and `toSha`. */
export async function getFileDiff(
  vaultDir: string,
  options: { filePath: string; fromSha?: string; toSha: string; oldFilePath?: string },
): Promise<GitFileDiff> {
  await requireVaultGitRepo(vaultDir);

  const filePath = normalizeGitPath(options.filePath);
  const oldFilePath =
    options.oldFilePath !== undefined ? normalizeGitPath(options.oldFilePath) : undefined;
  const toSha = validateRef(options.toSha);

  let fromSha: string;
  if (options.fromSha !== undefined) {
    fromSha = validateRef(options.fromSha);
  } else {
    let revOut: string;
    try {
      revOut = await runGit(vaultDir, ["rev-list", "--parents", "-n", "1", toSha]);
    } catch (err) {
      rethrowNotFound(err, `Commit not found: ${toSha}`);
    }
    const tokens = revOut.trim().split(/\s+/).filter(Boolean);
    fromSha = tokens.length > 1 ? tokens[1] : EMPTY_TREE_SHA;
  }

  let useBlobPair = false;
  if (oldFilePath !== undefined && oldFilePath !== filePath) {
    const [oldExists, newExists] = await Promise.all([
      gitObjectExists(vaultDir, `${fromSha}:${oldFilePath}`),
      gitObjectExists(vaultDir, `${toSha}:${filePath}`),
    ]);
    useBlobPair = oldExists && newExists;
  }

  const diffArgs = useBlobPair
    ? ["diff", "--no-color", "--unified=3", "--no-ext-diff", `${fromSha}:${oldFilePath}`, `${toSha}:${filePath}`]
    : [
        "diff",
        "--no-color",
        "--unified=3",
        "--no-ext-diff",
        "-M",
        fromSha,
        toSha,
        "--",
        ...(oldFilePath !== undefined && oldFilePath !== filePath ? [oldFilePath, filePath] : [filePath]),
      ];

  let rawDiff: string;
  try {
    rawDiff = await runGit(vaultDir, diffArgs);
  } catch (err) {
    if (err instanceof GitCommandError && err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
      return {
        fromSha,
        toSha,
        filePath,
        ...(oldFilePath !== undefined ? { oldFilePath } : {}),
        isBinary: false,
        tooLarge: true,
        additions: 0,
        deletions: 0,
        hunks: [],
      };
    }
    rethrowNotFound(err, `Commit or file not found for diff: ${fromSha}..${toSha}`);
  }

  if (Buffer.byteLength(rawDiff, "utf8") > MAX_CONTENT_BYTES) {
    return {
      fromSha,
      toSha,
      filePath,
      ...(oldFilePath !== undefined ? { oldFilePath } : {}),
      isBinary: false,
      tooLarge: true,
      additions: 0,
      deletions: 0,
      hunks: [],
    };
  }

  const parsed = parseUnifiedDiff(rawDiff);
  return {
    fromSha,
    toSha,
    filePath,
    ...(oldFilePath !== undefined ? { oldFilePath } : {}),
    isBinary: parsed.isBinary,
    tooLarge: false,
    additions: parsed.additions,
    deletions: parsed.deletions,
    hunks: parsed.hunks,
  };
}

/** Read a historical file snapshot at a specific commit with size and binary guards. */
export async function getFileAtCommit(
  vaultDir: string,
  sha: string,
  filePath: string,
): Promise<GitFileSnapshot> {
  await requireVaultGitRepo(vaultDir);

  const validSha = validateRef(sha);
  const validPath = normalizeGitPath(filePath);
  const spec = `${validSha}:${validPath}`;

  let objectType: string;
  let rawSize: string;
  try {
    [objectType, rawSize] = await Promise.all([
      runGit(vaultDir, ["cat-file", "-t", spec]),
      runGit(vaultDir, ["cat-file", "-s", spec]),
    ]);
  } catch (err) {
    rethrowNotFound(err, `File not found at ${validSha}: ${validPath}`);
  }

  if (objectType.trim() !== "blob") {
    throw new GitNotFoundError(`File not found at ${validSha}: ${validPath}`);
  }

  const sizeBytes = Number.parseInt(rawSize.trim(), 10);
  if (!Number.isFinite(sizeBytes)) {
    throw new GitNotFoundError(`Invalid object size for ${spec}`);
  }

  if (sizeBytes > MAX_CONTENT_BYTES) {
    return {
      kind: "too-large",
      sha: validSha,
      filePath: validPath,
      sizeBytes,
    };
  }

  let contentBuffer: Buffer;
  try {
    contentBuffer = await runGit(vaultDir, ["cat-file", "-p", spec], { encoding: "buffer" });
  } catch (err) {
    rethrowNotFound(err, `File not found at ${validSha}: ${validPath}`);
  }

  const sniffWindow = contentBuffer.subarray(0, BINARY_SNIFF_BYTES);
  if (sniffWindow.includes(0)) {
    return {
      kind: "binary",
      sha: validSha,
      filePath: validPath,
      sizeBytes: contentBuffer.length,
    };
  }

  return {
    kind: "text",
    sha: validSha,
    filePath: validPath,
    content: contentBuffer.toString("utf8"),
    sizeBytes: contentBuffer.length,
  };
}
