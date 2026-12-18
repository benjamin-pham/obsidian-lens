# Vault Git History Viewer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a read-only Git file history viewer in Obsidian Lens supporting vault-wide and per-file commit timelines, three comparison modes (`parent → commit`, `commit → HEAD`, `A ↔ B`), Diff (Unified/Split) and rendered Markdown Snapshot views, while hiding all history UI for non-Git vaults.

**Architecture:** A standalone server-side Git engine (`web/src/lib/git/`) executes `git` safely via `execFile` (no shell, sanitized env, repo boundary verification) and feeds five no-store Next.js API routes under `web/src/app/api/v/[vault]/history/`. On the client, a per-vault `useGitHistoryStatus` hook gates all UI entry points (Ribbon, MobileHeader, `Ctrl/Cmd+Shift+H`, RightSidebar `History` tab, and the `__history__` workspace tab rendered in `WorkspaceShell`).

**Tech Stack:** Next.js 16.5 (App Router, `cacheComponents: true`), React 19, TypeScript 5, Zustand 5, Tailwind CSS v4, `@base-ui/react`, `lucide-react`, `gray-matter`, `parseNoteMarkdown` (`web/src/lib/obsidian/parser.ts`), Vitest 4.

**Spec:** [2026-12-18-git-file-history-design.md](file:///c:/NB-MBWorks/programing/mbknowledge/obsidian-web/docs/superpowers/specs/2026-12-18-git-file-history-design.md)

## Global Constraints

- Run all commands (`npm test`, `npx vitest run`, `npm run lint`, `npm run build`) from `web/`, never the repo root.
- Route handlers under `web/src/app/api/v/[vault]/history/` MUST NOT export segment config (`runtime`, `dynamic`) because `web/next.config.ts` enables `cacheComponents: true`.
- Every history API response MUST set `Cache-Control: no-store` and use `vaultFromRouteParam` + `resolveVaultDir` + `vaultNotFoundResponse()` from `@/lib/obsidian/vault-api` and `@/lib/obsidian/vault-registry`.
- Never use a shell (`shell: false` / `execFile` only) when invoking `git`; always pass `-c core.quotepath=false --no-pager`, strip ambient `GIT_*` env vars, and place `--` before file paths.
- Dotfiles and dot-directories (any segment starting with `.`, including `.obsidian/`, `.git/`, `.trash/`) are completely excluded from Git queries/results and rejected with `400` if explicitly requested.
- If a vault is not its own Git repository (`isGitRepo === false`), zero history UI is shown and `Ctrl/Cmd+Shift+H` is a no-op.
- Vitest defaults to `environment: "node"`; every React/DOM test file MUST start with `// @vitest-environment jsdom`.
- Never modify or rely on `knowledge/` vaults in tests; use temporary directories in `os.tmpdir()`.

## Review Focus

1. **Non-Git vault inside a parent Git repo** (e.g. a vault folder without `.git` nested inside `obsidian-web`): `assertVaultGitRepo` must compare `realpath(git rev-parse --show-toplevel)` against `realpath(vaultDir)` (case-insensitively on Windows) and return `isGitRepo: false` — pinned in Task 1.
2. **Renamed file in per-file history (`--follow`)**: selecting a commit from *before* the rename must use `commit.filePathAtCommit` (not the current filename) when fetching `/snapshot` and `/diff` — pinned in Task 3 and Task 7.
3. **Commit that only touched `.obsidian/` or dotfiles**: vault-wide `listCommits` must exclude it via Git pathspecs so pagination never returns empty commits, and direct dotfile requests return `400` — pinned in Task 3 and Task 4.
4. **Switching from a Git vault to a non-Git vault while `__history__` tab or `rightPanelTab: "history"` is active**: `switchVault` and `WorkspaceShell` must clear `historyViewActive` and fall back `rightPanelTab` to `"outline"` — pinned in Task 5 and Task 8.
5. **Deleted file (`status: "D"`) in Snapshot view**: must render a `"File deleted in this commit"` notice with a button to view the snapshot at `fromSha` instead of an error — pinned in Task 6.

---

## File Structure

### New Files
- `web/src/lib/git/types.ts` — Shared TypeScript types for repo status, commits, changed files, diffs, and snapshots.
- `web/src/lib/git/validate.ts` — Strict `validateRef`, `normalizeGitPath`, `isHiddenGitPath`, and `GitValidationError`.
- `web/src/lib/git/runner.ts` — Safe `execFile("git", ...)` runner, env sanitizer, `assertVaultGitRepo`, `EMPTY_TREE_SHA`, `MAX_CONTENT_BYTES`.
- `web/src/lib/git/diff-parser.ts` — Pure unified diff parser (`parseUnifiedDiff`).
- `web/src/lib/git/history.ts` — Read-only Git query functions (`getRepoStatus`, `listCommits`, `getCommitDetail`, `getFileDiff`, `getFileAtCommit`).
- `web/src/lib/git/api-helpers.ts` — Route helper (`resolveGitVault`, `gitErrorResponse`, `noStoreJson`).
- `web/src/app/api/v/[vault]/history/status/route.ts` — `GET /status`.
- `web/src/app/api/v/[vault]/history/commits/route.ts` — `GET /commits`.
- `web/src/app/api/v/[vault]/history/commits/[sha]/route.ts` — `GET /commits/[sha]`.
- `web/src/app/api/v/[vault]/history/diff/route.ts` — `GET /diff`.
- `web/src/app/api/v/[vault]/history/snapshot/route.ts` — `GET /snapshot`.
- `web/src/components/history/use-git-history-status.ts` — Per-vault client hook fetching `/history/status`.
- `web/src/components/history/diff-viewer.tsx` — Unified & Split diff renderer + binary/too-large/empty states.
- `web/src/components/history/snapshot-viewer.tsx` — Markdown (`NoteProperties` + `NoteProse`), text, binary/too-large, and deleted-file snapshot viewer.
- `web/src/components/history/commit-list.tsx` — Commit timeline, pagination, and `A ↔ B` two-commit selector.
- `web/src/components/history/commit-detail.tsx` — Commit header, changed-files bar, comparison/view toggles, Diff/Snapshot host.
- `web/src/components/history/history-view.tsx` — Main 2-column (desktop) / master-detail (mobile) History tab view.
- `web/src/components/history/file-history-sidebar.tsx` — Right Sidebar per-file quick commit list.

### Modified Files
- `web/src/stores/workspace-store.ts` — Add `HISTORY_TAB_SLUG`, `HistoryTarget`, `historyViewActive`, `historyTarget`, `openHistoryTab`, `setHistoryViewActive`, `RightPanelTab` `"history"`, and `switchVault` reset.
- `web/src/components/layout/ribbon.tsx` — Add History button (only when `isGitRepo`).
- `web/src/components/layout/mobile-header.tsx` — Add History button (only when `isGitRepo`).
- `web/src/components/layout/tab-bar.tsx` — Render `__history__` tab when open (only when `isGitRepo`) and switch cleanly between note tabs and History tab.
- `web/src/components/layout/right-sidebar.tsx` — Add `History` tab rendering `FileHistorySidebar` (only when `isGitRepo`, fallback to `"outline"` otherwise).
- `web/src/components/layout/workspace-shell.tsx` — Render `HistoryView` in main pane when `historyViewActive && isGitRepo`, register `Ctrl/Cmd+Shift+H` shortcut when `isGitRepo`, and deactivate `historyViewActive` on non-Git vaults.

### Test Files
- `web/tests/lib/git/validate.test.ts`
- `web/tests/lib/git/runner.test.ts`
- `web/tests/lib/git/diff-parser.test.ts`
- `web/tests/lib/git/history.test.ts`
- `web/tests/app/api/v/[vault]/history/routes.test.ts`
- `web/tests/stores/workspace-store-history.test.ts`
- `web/tests/components/history/use-git-history-status.test.tsx`
- `web/tests/components/history/diff-viewer.test.tsx`
- `web/tests/components/history/snapshot-viewer.test.tsx`
- `web/tests/components/history/history-view.test.tsx`
- `web/tests/components/history/workspace-integration.test.tsx`

---

### Task 1: Git Types, Validation & Safe CLI Runner

**Files:**
- Create: `web/src/lib/git/types.ts`
- Create: `web/src/lib/git/validate.ts`
- Create: `web/src/lib/git/runner.ts`
- Test: `web/tests/lib/git/validate.test.ts`
- Test: `web/tests/lib/git/runner.test.ts`

**Interfaces:**
- Produces (`web/src/lib/git/types.ts`): `GitRepoStatus`, `GitCommitSummary`, `GitCommitDetail`, `GitFileStatus`, `GitChangedFile`, `DiffLine`, `DiffHunk`, `GitFileDiff`, `GitFileSnapshot`, `GitSnapshotApiResponse`
- Produces (`web/src/lib/git/validate.ts`):
  - `class GitValidationError extends Error`
  - `validateRef(ref: string): string`
  - `normalizeGitPath(rawPath: string): string`
  - `isHiddenGitPath(filePath: string): boolean`
- Produces (`web/src/lib/git/runner.ts`):
  - `EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"`
  - `MAX_CONTENT_BYTES = 512 * 1024`
  - `class GitCommandError extends Error` (`code`, `stderr`, `exitCode`)
  - `runGit(vaultDir: string, args: string[], options?: { encoding?: "utf8" | "buffer"; maxBuffer?: number; timeoutMs?: number }): Promise<string | Buffer>`
  - `assertVaultGitRepo(vaultDir: string): Promise<boolean>`

- [ ] **Step 1: Write failing tests for `validate.ts` and `runner.ts`**

Create `web/tests/lib/git/validate.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import {
  GitValidationError,
  isHiddenGitPath,
  normalizeGitPath,
  validateRef,
} from "@/lib/git/validate";

describe("validateRef", () => {
  it("accepts HEAD and 7-40 char hex SHAs", () => {
    expect(validateRef("HEAD")).toBe("HEAD");
    expect(validateRef("a1b2c3d")).toBe("a1b2c3d");
    expect(validateRef("A1B2C3D4E5F60718293A4B5C6D7E8F9012345678")).toBe(
      "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
    );
  });

  it("rejects option injection, ranges, rev expressions, and short strings", () => {
    for (const bad of ["", "abc", "--exec=whoami", "HEAD~1", "main", "a1b2c3d..HEAD", "a1b2c3d "]) {
      expect(() => validateRef(bad)).toThrow(GitValidationError);
    }
  });
});

describe("normalizeGitPath & isHiddenGitPath", () => {
  it("accepts normal and Unicode vault paths in NFC", () => {
    expect(normalizeGitPath("notes/Tiếng Việt.md")).toBe("notes/Tiếng Việt.md");
    expect(normalizeGitPath("folder/sub/file.canvas")).toBe("folder/sub/file.canvas");
  });

  it("rejects traversal, absolute paths, backslashes, NUL, and dotfiles", () => {
    for (const bad of [
      "",
      "../secret.md",
      "notes/../secret.md",
      "/etc/passwd",
      "notes\\a.md",
      "a\0b.md",
      ".obsidian/workspace.json",
      "notes/.hidden.md",
      ".git/config",
    ]) {
      expect(() => normalizeGitPath(bad)).toThrow(GitValidationError);
    }
  });

  it("detects hidden segments at any depth", () => {
    expect(isHiddenGitPath(".obsidian/app.json")).toBe(true);
    expect(isHiddenGitPath("a/.trash/note.md")).toBe(true);
    expect(isHiddenGitPath("a/b/note.md")).toBe(false);
  });
});
```

Create `web/tests/lib/git/runner.test.ts` testing:
1. A temp directory initialized with `git init` returns `assertVaultGitRepo(dir) === true`.
2. A non-git subdirectory created **inside** a parent git repo returns `assertVaultGitRepo(subDir) === false` (Review Focus #1).
3. A temp directory outside any git repo returns `assertVaultGitRepo(dir) === false`.
4. Ambient `process.env.GIT_DIR` pointing to another repo does NOT cause `assertVaultGitRepo` on a non-git dir to return `true`.

- [ ] **Step 2: Run tests to verify they fail**

Run (from `web/`): `npx vitest run tests/lib/git/validate.test.ts tests/lib/git/runner.test.ts`
Expected: FAIL with module-not-found errors for `@/lib/git/validate` and `@/lib/git/runner`.

- [ ] **Step 3: Implement `types.ts`, `validate.ts`, and `runner.ts`**

- Create `web/src/lib/git/types.ts` with all interfaces from Spec Section 3.1 plus `GitSnapshotApiResponse` (union of `{ kind: "markdown"; sha: string; filePath: string; frontmatter: Record<string, unknown>; html: string; sizeBytes: number }`, `{ kind: "text"; sha: string; filePath: string; content: string; sizeBytes: number }`, `{ kind: "binary" | "too-large"; sha: string; filePath: string; sizeBytes: number }`).
- Create `web/src/lib/git/validate.ts` implementing `GitValidationError`, `validateRef`, `normalizeGitPath`, and `isHiddenGitPath`.
- Create `web/src/lib/git/runner.ts` implementing `EMPTY_TREE_SHA`, `MAX_CONTENT_BYTES`, `GitCommandError`, `runGit` (via `execFile("git", ["-c", "core.quotepath=false", "--no-pager", ...args], { cwd: vaultDir, env: sanitizedEnv, timeout: timeoutMs ?? 10_000, maxBuffer: maxBuffer ?? 4 * 1024 * 1024, windowsHide: true })`), and `assertVaultGitRepo` (comparing `fs.realpath(toplevel)` with `fs.realpath(vaultDir)`, case-insensitively on `process.platform === "win32"`).

- [ ] **Step 4: Run tests to verify they pass**

Run (from `web/`): `npx vitest run tests/lib/git/validate.test.ts tests/lib/git/runner.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/git/types.ts web/src/lib/git/validate.ts web/src/lib/git/runner.ts web/tests/lib/git/validate.test.ts web/tests/lib/git/runner.test.ts
git commit -m "feat(git): add types, input validation, and safe git runner"
```

---

### Task 2: Unified Diff Parser

**Files:**
- Create: `web/src/lib/git/diff-parser.ts`
- Test: `web/tests/lib/git/diff-parser.test.ts`

**Interfaces:**
- Consumes: `DiffHunk`, `DiffLine` from `@/lib/git/types`
- Produces: `parseUnifiedDiff(rawDiff: string): { hunks: DiffHunk[]; additions: number; deletions: number; isBinary: boolean }`

- [ ] **Step 1: Write failing tests in `web/tests/lib/git/diff-parser.test.ts`**

Test cases:
1. Empty string → `{ hunks: [], additions: 0, deletions: 0, isBinary: false }`.
2. Binary diff (`Binary files a/img.png and b/img.png differ` or `GIT binary patch`) → `{ hunks: [], additions: 0, deletions: 0, isBinary: true }`.
3. Multi-hunk unified diff with context, `+`, `-` lines → verifies exact `oldStart`, `oldLines`, `newStart`, `newLines`, per-line `oldLineNumber` / `newLineNumber` (null on the opposite side), `additions`, and `deletions`.
4. Root commit all-additions hunk (`@@ -0,0 +1,3 @@`) and full deletion hunk (`@@ -1,2 +0,0 @@`).
5. `\ No newline at end of file` line does not shift line numbers or emit a bogus line.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/git/diff-parser.test.ts`
Expected: FAIL with module-not-found for `@/lib/git/diff-parser`.

- [ ] **Step 3: Implement `parseUnifiedDiff` in `web/src/lib/git/diff-parser.ts`**

Parse hunk headers with `/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/`, track `oldLine` and `newLine` counters, skip file header lines before the first `@@` and `\ No newline at end of file` lines, and detect `Binary files ` / `GIT binary patch`.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/git/diff-parser.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/git/diff-parser.ts web/tests/lib/git/diff-parser.test.ts
git commit -m "feat(git): add unified diff parser"
```

---

### Task 3: Git History Query Service

**Files:**
- Create: `web/src/lib/git/history.ts`
- Test: `web/tests/lib/git/history.test.ts`

**Interfaces:**
- Consumes: `types.ts`, `validate.ts`, `runner.ts`, `diff-parser.ts`
- Produces (`web/src/lib/git/history.ts`):
  - `class GitNotRepoError extends Error`
  - `class GitNotFoundError extends Error`
  - `getRepoStatus(vaultDir: string): Promise<GitRepoStatus>`
  - `listCommits(vaultDir: string, options?: { filePath?: string; limit?: number; skip?: number; query?: string }): Promise<{ commits: GitCommitSummary[]; hasMore: boolean }>`
  - `getCommitDetail(vaultDir: string, sha: string, fromSha?: string): Promise<{ commit: GitCommitDetail; files: GitChangedFile[] }>`
  - `getFileDiff(vaultDir: string, options: { filePath: string; fromSha?: string; toSha: string; oldFilePath?: string }): Promise<GitFileDiff>`
  - `getFileAtCommit(vaultDir: string, sha: string, filePath: string): Promise<GitFileSnapshot>`

- [ ] **Step 1: Write failing integration tests in `web/tests/lib/git/history.test.ts`**

Create a helper that builds a real temporary Git repo in `os.tmpdir()` (cleaned up in `afterAll`) with commits:
- Commit 1 (root): adds `welcome.md` and `Tiếng Việt.md`.
- Commit 2: modifies ONLY `.obsidian/workspace.json` (dotfile-only commit — Review Focus #3).
- Commit 3: modifies `welcome.md` AND `.obsidian/app.json` (mixed commit).
- Commit 4: renames `welcome.md` → `docs/intro.md` with edits (`--follow` — Review Focus #2).
- Commit 5: adds binary file `image.bin` (with NUL bytes) and deletes `Tiếng Việt.md`.

Assert:
- `getRepoStatus`: non-git dir → `{ isGitRepo: false, hasCommits: false }`; fresh `git init` dir → `{ isGitRepo: true, hasCommits: false }`; populated repo → `{ isGitRepo: true, hasCommits: true, headSha, branch }`.
- `listCommits` (vault-wide): returns 4 commits (Commit 2 excluded!), `hasMore` works with `limit: 2, skip: 0` and `skip: 2`, and `query` filters commit messages case-insensitively.
- `listCommits` (per-file `docs/intro.md`): returns Commits 4, 3, 1 via `--follow` with `filePathAtCommit === "welcome.md"` on Commits 3 & 1 and `"docs/intro.md"` on Commit 4.
- `getCommitDetail(dir, commit3)`: includes `welcome.md`, excludes `.obsidian/app.json`.
- `getCommitDetail(dir, commit5, commit1)` (range `A ↔ B`): lists net changed files excluding dotfiles.
- `getFileDiff`: root commit (`fromSha` omitted → uses `EMPTY_TREE_SHA`), `commit → HEAD`, `A ↔ B`, rename diff with `oldFilePath`, and binary file diff (`isBinary: true`).
- `getFileAtCommit`: returns `kind: "text"` for `welcome.md` at Commit 1, `kind: "binary"` for `image.bin`, throws `GitNotFoundError` for missing file/commit, and returns `kind: "too-large"` when file exceeds `MAX_CONTENT_BYTES`.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/lib/git/history.test.ts`
Expected: FAIL with module-not-found for `@/lib/git/history`.

- [ ] **Step 3: Implement `web/src/lib/git/history.ts`**

Implement all 5 query functions per Spec Section 3.5:
- Guard every query (except `getRepoStatus`) with `assertVaultGitRepo(vaultDir)` → throw `GitNotRepoError` if false.
- Validate all `sha`/`fromSha`/`toSha` via `validateRef` and `filePath`/`oldFilePath` via `normalizeGitPath`.
- In `listCommits`: use `\x1e` record separator and `\x1f` field separator (`%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%aI`); in vault-wide mode append `-- . ":(exclude).*" ":(exclude)*/.*"`; in per-file mode use `--follow --name-only -- <filePath>` and capture the filename line after each record as `filePathAtCommit`.
- In `getCommitDetail`: merge `--numstat -z` and `--name-status -z` outputs (using `git diff-tree --no-commit-id -r --root -M -m --first-parent` when `fromSha` is omitted, or `git diff -M <fromSha> <sha>` when `fromSha` is provided), filtering out `isHiddenGitPath`.
- In `getFileDiff`: resolve `fromSha` via `git rev-list --parents -n 1 <toSha>` (falling back to `EMPTY_TREE_SHA` for root commit); handle rename pairs via `<fromSha>:<oldFilePath>` vs `<toSha>:<filePath>` when both paths exist, falling back to `git diff --no-color --unified=3 --no-ext-diff -M <fromSha> <toSha> -- ...`; check `Buffer.byteLength` against `MAX_CONTENT_BYTES`.
- In `getFileAtCommit`: run `git cat-file -s <sha>:<filePath>` first; if > `MAX_CONTENT_BYTES`, return `too-large`; otherwise `git cat-file -p` as `Buffer`, sniff first 8192 bytes for `0x00` for `binary`, else UTF-8 `text`.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/lib/git/history.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/git/history.ts web/tests/lib/git/history.test.ts
git commit -m "feat(git): implement read-only vault git history queries"
```

---

### Task 4: History API Routes & Snapshot Markdown Rendering

**Files:**
- Create: `web/src/lib/git/api-helpers.ts`
- Create: `web/src/app/api/v/[vault]/history/status/route.ts`
- Create: `web/src/app/api/v/[vault]/history/commits/route.ts`
- Create: `web/src/app/api/v/[vault]/history/commits/[sha]/route.ts`
- Create: `web/src/app/api/v/[vault]/history/diff/route.ts`
- Create: `web/src/app/api/v/[vault]/history/snapshot/route.ts`
- Test: `web/tests/app/api/v/[vault]/history/routes.test.ts`

**Interfaces:**
- Consumes: `vaultFromRouteParam`, `vaultNotFoundResponse` (`@/lib/obsidian/vault-api`), `resolveVaultDir`, `getVaultIndex` (`@/lib/obsidian/vault-registry`), `parseNoteMarkdown` (`@/lib/obsidian/parser`), `gray-matter`, and `web/src/lib/git/history.ts`
- Produces: The 5 HTTP `GET` handlers documented in Spec Section 4 (no segment config exports; `Cache-Control: no-store` on all responses).

- [ ] **Step 1: Write failing API route tests in `web/tests/app/api/v/[vault]/history/routes.test.ts`**

Using a temp `KNOWLEDGE_ROOT` containing one Git vault (`git-vault` with a `.md` note containing frontmatter + wiki-link + heading, a `.obsidian/app.json` change, and a binary file) and one non-Git vault (`plain-vault`), mock `resolveVaultDir` and `getVaultIndex` (or inject via route helper) and test:
1. `GET /status`: `git-vault` → `200 { isGitRepo: true, hasCommits: true, ... }`, `plain-vault` → `200 { isGitRepo: false, hasCommits: false }`, unknown vault → `404 { error: "Vault not found" }`, all with `Cache-Control: no-store`.
2. `GET /commits`: `git-vault` returns commits excluding dotfile-only commits; `plain-vault` → `404`; `?file=.obsidian/app.json` → `400` (Review Focus #3).
3. `GET /commits/[sha]`: valid SHA → `200 { commit, files }`; `?from=<sha>` → range files; invalid SHA (`--bad`) → `400`; missing SHA → `404`.
4. `GET /diff`: valid `file` & `to` → `200 GitFileDiff`; missing `file` or invalid `to` → `400`; `plain-vault` → `404`.
5. `GET /snapshot`: `.md` file → `200 { kind: "markdown", frontmatter, html, sha, filePath, sizeBytes }` with sanitized HTML rendered via `parseNoteMarkdown`; `.txt`/`.canvas` → `{ kind: "text", content }`; binary → `{ kind: "binary" }`; dotfile path → `400`.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/app/api/v/[vault]/history/routes.test.ts`
Expected: FAIL with module-not-found for the route handlers.

- [ ] **Step 3: Implement `api-helpers.ts` and the 5 route handlers**

- `web/src/lib/git/api-helpers.ts`: `noStoreJson(body, status = 200)`, `resolveGitVault(rawVault)` (calls `vaultFromRouteParam` + `resolveVaultDir`), `gitErrorResponse(error)` mapping `GitValidationError` → `400`, `GitNotRepoError` → `404 { error: "Vault is not a Git repository" }`, `GitNotFoundError` → `404 { error: "Commit or file not found" }`, unknown errors → `500 { error: "Failed to read Git history" }` (never leaking disk paths).
- Implement all 5 `GET` route handlers without exporting `runtime` or `dynamic`.
- In `snapshot/route.ts`: for `.md` files, parse with `gray-matter`, call `getVaultIndex(vaultName)`, and render via `parseNoteMarkdown(parsed.content, filePath.replace(/\.md$/i, ""), vaultIndex)`.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/app/api/v/[vault]/history/routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/lib/git/api-helpers.ts web/src/app/api/v/\[vault\]/history/ web/tests/app/api/v/\[vault\]/history/routes.test.ts
git commit -m "feat(api): add vault git history endpoints and markdown snapshot rendering"
```

---

### Task 5: Workspace Store & `useGitHistoryStatus` Hook

**Files:**
- Modify: `web/src/stores/workspace-store.ts`
- Create: `web/src/components/history/use-git-history-status.ts`
- Test: `web/tests/stores/workspace-store-history.test.ts`
- Test: `web/tests/components/history/use-git-history-status.test.tsx`

**Interfaces:**
- Produces (`web/src/stores/workspace-store.ts`):
  - `HISTORY_TAB_SLUG = "__history__"`
  - `export interface HistoryTarget { scope: "vault" | "file"; filePath?: string; commitSha?: string; compareFromSha?: string }`
  - `WorkspaceTab.kind?: "note" | "graph" | "history"`
  - `RightPanelTab` adds `"history"`
  - State: `historyViewActive: boolean`, `historyTarget: HistoryTarget | null`
  - Actions: `openHistoryTab: (target?: HistoryTarget) => void`, `setHistoryViewActive: (active: boolean) => void`, `closeHistoryTab: () => void`
- Produces (`web/src/components/history/use-git-history-status.ts`):
  - `useGitHistoryStatus(vault: string): GitRepoStatus`
  - `resetGitHistoryStatusForTests(): void`

- [ ] **Step 1: Write failing tests for store and hook**

Create `web/tests/stores/workspace-store-history.test.ts`:
- `openHistoryTab({ scope: "file", filePath: "a.md", commitSha: "1234567" })` sets `historyViewActive: true`, `globalGraphActive: false`, `historyTarget`, and ensures `__history__` tab exists in `openTabs`.
- `openGlobalGraphTab()` sets `historyViewActive: false`.
- `syncActiveNote("other", "Other")` sets `historyViewActive: false`.
- `closeHistoryTab()` removes `__history__` from `openTabs`, sets `historyViewActive: false`, and clears `historyTarget`.
- `switchVault("other-vault")` resets `historyViewActive: false` and `historyTarget: null` (Review Focus #4).

Create `web/tests/components/history/use-git-history-status.test.tsx` (`// @vitest-environment jsdom`):
- Initially returns `{ isGitRepo: false, hasCommits: false }`.
- Fetches `/api/v/<encoded-vault>/history/status` once per vault and updates consumers.
- Caches per vault name so switching vaults fetches the new vault's status independently.
- On non-200 or network error, stays `{ isGitRepo: false, hasCommits: false }`.

- [ ] **Step 2: Run tests to verify they fail**

Run (from `web/`): `npx vitest run tests/stores/workspace-store-history.test.ts tests/components/history/use-git-history-status.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Update `workspace-store.ts` and create `use-git-history-status.ts`**

- Update `web/src/stores/workspace-store.ts` with `HISTORY_TAB_SLUG`, `HistoryTarget`, `historyViewActive`, `historyTarget`, `openHistoryTab`, `setHistoryViewActive`, `closeHistoryTab`, `"history"` in `RightPanelTab`, and reset in `switchVault` / `openGlobalGraphTab` / `syncActiveNote`.
- Create `web/src/components/history/use-git-history-status.ts` following the `useSyncExternalStore` pattern from `web/src/components/agent/use-agent-availability.ts`, keyed by vault name in a `Map<string, VaultStatusEntry>`.

- [ ] **Step 4: Run tests (including existing workspace-store tests)**

Run (from `web/`): `npx vitest run tests/stores/ tests/components/history/use-git-history-status.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/stores/workspace-store.ts web/src/components/history/use-git-history-status.ts web/tests/stores/workspace-store-history.test.ts web/tests/components/history/use-git-history-status.test.tsx
git commit -m "feat(history): add workspace store state and git status hook"
```

---

### Task 6: Diff Viewer & Snapshot Viewer Components

**Files:**
- Create: `web/src/components/history/diff-viewer.tsx`
- Create: `web/src/components/history/snapshot-viewer.tsx`
- Test: `web/tests/components/history/diff-viewer.test.tsx`
- Test: `web/tests/components/history/snapshot-viewer.test.tsx`

**Interfaces:**
- Consumes: `GitFileDiff`, `GitSnapshotApiResponse` (`@/lib/git/types`), `NoteProse` (`@/components/obsidian/note-prose`), `NoteProperties` (`@/components/obsidian/note-properties`)
- Produces:
  - `DiffViewer({ diff, layout, loading, error }: { diff: GitFileDiff | null; layout: "unified" | "split"; loading?: boolean; error?: string | null })`
  - `SnapshotViewer({ snapshot, deletedInCommit, fromSha, onViewPreviousVersion, loading, error }: { snapshot: GitSnapshotApiResponse | null; deletedInCommit?: boolean; fromSha?: string; onViewPreviousVersion?: () => void; loading?: boolean; error?: string | null })`

- [ ] **Step 1: Write failing tests**

Create `web/tests/components/history/diff-viewer.test.tsx` (`// @vitest-environment jsdom`):
- Renders Unified diff lines with old/new line numbers and `+`/`-` indicators.
- Renders Split (side-by-side) diff pairing deletions on the left and additions on the right.
- Renders informative states for `isBinary: true`, `tooLarge: true`, and empty `hunks: []` ("No text changes").

Create `web/tests/components/history/snapshot-viewer.test.tsx` (`// @vitest-environment jsdom`):
- Renders Markdown snapshot via `NoteProse` + `NoteProperties` with `"Snapshot at <shortSha>"` banner.
- Renders Text snapshot inside `<pre><code>`.
- Renders Binary / TooLarge metadata card with file path and formatted size.
- When `deletedInCommit` is true, renders `"File deleted in this commit"` and clicking `"View previous version"` invokes `onViewPreviousVersion` (Review Focus #5).

- [ ] **Step 2: Run tests to verify they fail**

Run (from `web/`): `npx vitest run tests/components/history/diff-viewer.test.tsx tests/components/history/snapshot-viewer.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `diff-viewer.tsx` and `snapshot-viewer.tsx`**

- Implement `DiffViewer` with a pure helper `pairSplitRows(lines: DiffLine[])` that aligns adjacent `del` and `add` runs side-by-side for Split mode.
- Implement `SnapshotViewer` reusing `NoteProperties` and `NoteProse` for `kind === "markdown"`, handling `deletedInCommit` cleanly before showing missing-file errors.

- [ ] **Step 4: Run tests to verify they pass**

Run (from `web/`): `npx vitest run tests/components/history/diff-viewer.test.tsx tests/components/history/snapshot-viewer.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/history/diff-viewer.tsx web/src/components/history/snapshot-viewer.tsx web/tests/components/history/diff-viewer.test.tsx web/tests/components/history/snapshot-viewer.test.tsx
git commit -m "feat(history): add diff viewer and snapshot viewer components"
```

---

### Task 7: Commit List, Commit Detail & Main History View

**Files:**
- Create: `web/src/components/history/commit-list.tsx`
- Create: `web/src/components/history/commit-detail.tsx`
- Create: `web/src/components/history/history-view.tsx`
- Test: `web/tests/components/history/history-view.test.tsx`

**Interfaces:**
- Consumes: `useVault` (`@/components/obsidian/vault-context`), `useWorkspaceStore`, `useGitHistoryStatus`, `DiffViewer`, `SnapshotViewer`, `noteHref` (`@/lib/obsidian/url`), `NoteSummary` (`@/lib/obsidian/types`)
- Produces: `HistoryView({ notes }: { notes: NoteSummary[] })`

- [ ] **Step 1: Write failing tests in `web/tests/components/history/history-view.test.tsx` (`// @vitest-environment jsdom`)**

Mock `global.fetch` for the 5 `/api/v/[vault]/history/*` endpoints and assert:
1. Vault-wide mode loads `/commits`, auto-selects the first commit, loads `/commits/[sha]`, lists changed files, and loads `/diff` for the first file.
2. Switching to `"Commit → Current"` calls `/diff` with `from=<sha>&to=HEAD`.
3. Switching to `"Snapshot"` calls `/snapshot?file=...&sha=...` and renders the Markdown snapshot.
4. Enabling `"Compare 2 commits"` (`A ↔ B`) and clicking two commits assigns the older commit as `from` and the newer as `to`, requesting `/commits/<to>?from=<from>` and `/diff?from=<from>&to=<to>`.
5. In per-file mode with a renamed file (`commit.filePathAtCommit === "old-name.md"` while current filter is `"new-name.md"`), clicking the older commit requests `/snapshot?file=old-name.md&sha=...` (Review Focus #2).
6. Empty Git repo (`hasCommits: false`) renders `"No commits yet"` without calling `/commits`.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/components/history/history-view.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `commit-list.tsx`, `commit-detail.tsx`, and `history-view.tsx`**

- `commit-list.tsx`: commit rows, `"Load more"` pagination, `"Compare 2 commits"` toggle with `From` / `To` badges.
- `commit-detail.tsx`: commit metadata + copy SHA + `"Open current note"` link (only when file matches an entry in `notes`), changed-files strip with `A`/`M`/`D`/`R` badges and `+add/-del`, compare-mode selector (`Parent → Commit` | `Commit → Current` | `A ↔ B`), view-mode toggle (`Diff` with `Unified`/`Split` | `Snapshot`).
- `history-view.tsx`: scope toggle (`All vault` ↔ `File` chip with clear button), debounced search input (300ms), branch badge, abortable `fetch` calls (via `AbortController` to avoid stale responses on rapid clicks), and responsive 2-column desktop / master-detail mobile layout.

- [ ] **Step 4: Run test to verify it passes**

Run (from `web/`): `npx vitest run tests/components/history/history-view.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/history/commit-list.tsx web/src/components/history/commit-detail.tsx web/src/components/history/history-view.tsx web/tests/components/history/history-view.test.tsx
git commit -m "feat(history): add commit list, commit detail, and main history view"
```

---

### Task 8: Workspace Integration (Ribbon, MobileHeader, TabBar, RightSidebar, WorkspaceShell)

**Files:**
- Create: `web/src/components/history/file-history-sidebar.tsx`
- Modify: `web/src/components/layout/ribbon.tsx`
- Modify: `web/src/components/layout/mobile-header.tsx`
- Modify: `web/src/components/layout/tab-bar.tsx`
- Modify: `web/src/components/layout/right-sidebar.tsx`
- Modify: `web/src/components/layout/workspace-shell.tsx`
- Test: `web/tests/components/history/workspace-integration.test.tsx`

**Interfaces:**
- Consumes: `useGitHistoryStatus`, `HistoryView`, `useWorkspaceStore` (`HISTORY_TAB_SLUG`, `openHistoryTab`, `setHistoryViewActive`, `closeHistoryTab`, `historyViewActive`), `useVault`
- Produces: Full workspace wiring with strict non-Git vault hiding.

- [ ] **Step 1: Write failing integration tests in `web/tests/components/history/workspace-integration.test.tsx` (`// @vitest-environment jsdom`)**

Test both vault types:
1. **Non-Git vault (`isGitRepo: false`):**
   - `Ribbon` renders no `"Git history"` button.
   - `MobileHeader` renders no `"Git history"` button.
   - `RightSidebar` renders no `"File history"` tab; if `rightPanelTab` was persisted as `"history"`, active tab falls back to `"outline"` (Review Focus #4).
   - `WorkspaceShell` ignores `Ctrl/Cmd+Shift+H` and does not render `HistoryView` even if `historyViewActive` was previously true.
2. **Git vault (`isGitRepo: true, hasCommits: true`):**
   - `Ribbon` renders `"Git history"` button; clicking it opens `__history__` tab (`historyViewActive === true`).
   - `RightSidebar` renders `"File history"` tab with `FileHistorySidebar`; clicking a commit opens `__history__` tab pre-filtered to `currentNote.filePath` and `commit.sha`.
   - `WorkspaceShell` toggles `HistoryView` on `Ctrl/Cmd+Shift+H`.

- [ ] **Step 2: Run test to verify it fails**

Run (from `web/`): `npx vitest run tests/components/history/workspace-integration.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `file-history-sidebar.tsx` and wire layout components**

- Create `web/src/components/history/file-history-sidebar.tsx`: loads `/api/v/[vault]/history/commits?file=<filePath>&limit=20` for `currentNote?.filePath`, renders compact commit list + `"Full history / Compare"` button; clicking a commit calls `openHistoryTab({ scope: "file", filePath, commitSha: commit.sha })` and invokes `onNavigate?.()`.
- `ribbon.tsx`: call `useGitHistoryStatus(vault)`; when `isGitRepo`, render `History` icon button opening `openHistoryTab({ scope: "vault" })`.
- `mobile-header.tsx`: call `useGitHistoryStatus(vault)`; when `isGitRepo`, render `History` icon button.
- `tab-bar.tsx`: include `__history__` tab in `displayTabs` when present in `openTabs` and `isGitRepo`; clicking it calls `setHistoryViewActive(true)`, clicking a note tab calls `setHistoryViewActive(false)`, closing it calls `closeHistoryTab()`.
- `right-sidebar.tsx`: call `useGitHistoryStatus(vault)`; include `"history"` tab only when `isGitRepo` (falling back `"history"` → `"outline"` when `!isGitRepo`, matching how `"chat"` falls back when `!agentEnabled`); pass `currentNote?.filePath` to `FileHistorySidebar`.
- `workspace-shell.tsx`: call `useGitHistoryStatus(vault)`; register `Ctrl/Cmd+Shift+H` when `isGitRepo`; render `<HistoryView notes={notes} />` in `<main>` when `mounted && historyViewActive && isGitRepo` (hiding `{children}` / `<EmptyTabState />`); auto-deactivate `historyViewActive` via `useEffect` if `!isGitRepo`.

- [ ] **Step 4: Run full verification suite**

Run (from `web/`):
- `npm test`
- `npm run lint`
- `npm run build`
Expected: All tests pass, zero lint errors, production build succeeds.

- [ ] **Step 5: Commit**

```bash
git add web/src/components/history/file-history-sidebar.tsx web/src/components/layout/ribbon.tsx web/src/components/layout/mobile-header.tsx web/src/components/layout/tab-bar.tsx web/src/components/layout/right-sidebar.tsx web/src/components/layout/workspace-shell.tsx web/tests/components/history/workspace-integration.test.tsx
git commit -m "feat(history): integrate git history into workspace shell, ribbon, tabs, and sidebar"
```
