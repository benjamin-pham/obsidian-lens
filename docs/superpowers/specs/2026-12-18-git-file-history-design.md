# Vault Git History Viewer — Design Spec

**Date:** 2026-12-18
**Status:** Approved for planning

## 1. Goal & Scope

Each vault under `knowledge/<vault>/` can be its own standalone Git repository. This feature adds a **read-only Git history UI** to Obsidian Lens so readers can inspect how vault files evolved over time directly from Git commit history.

### In Scope
- **Both vault-wide and per-file history:**
  - Vault-wide commit timeline showing every commit that touched content files, with the list of changed files per commit.
  - Per-file commit history (following renames via `git log --follow`) for the currently open note or any file selected in the history view.
- **Three comparison modes:**
  1. `parent → commit` (default when selecting a commit; uses Git's empty tree for root commits).
  2. `commit → HEAD` (one-click "Compare with current").
  3. Arbitrary `commit A ↔ commit B` comparison selected directly from the commit timeline.
- **Two content viewing modes:**
  - **Diff (raw text):** Unified and Side-by-side (Split) diff views with line numbers and theme-aware additions/deletions highlighting.
  - **Snapshot (rendered preview):** For `.md` files, renders the historical file through Obsidian Lens's existing Markdown pipeline (`gray-matter` + `parseMarkdown` + `sanitizeRenderedHtml`) with properties and prose styling. Non-Markdown text files (e.g., `.canvas`, `.json`, `.txt`) display as plain/code text; binary or oversized files show a structured metadata notice.
- **Hidden/config file exclusion:** Dotfiles and dot-directories (such as `.obsidian/`, `.trash/`, `.git/`, and any path with a segment starting with `.`) are completely hidden from commit lists, changed-file lists, diffs, and snapshots.
- **Strict hiding for non-Git vaults:** If a vault folder is **not** its own Git repository, all history UI entry points (Ribbon button, MobileHeader button, keyboard shortcut, Right Sidebar tab, and `__history__` workspace tab) are completely hidden and disabled.

### Non-Goals
- No write/mutation Git operations (no checkout, revert, restore, commit, pull, push, or staging).
- No uncommitted working-tree / dirty-state diffing (commit history from `HEAD` backwards only).
- No branch switcher or reflog browser (reads the vault's currently checked-out `HEAD` history).
- No interactive `.canvas` rendering for historical snapshots (historical `.canvas` files render as formatted text/diff).

---

## 2. Architecture Overview

The feature follows the same **Obsidian-native** pattern used by Global Graph (`__graph__` tab) + Local Graph (Right Sidebar tab):

```text
Browser (Client)
├── Ribbon / MobileHeader / Ctrl+Shift+H ──▶ opens __history__ tab (vault-wide)
├── RightSidebar ("history" tab)         ──▶ FileHistorySidebar (per-file quick list)
│                                            └── click commit ──▶ opens __history__ tab (file + commit)
└── WorkspaceShell (main pane)           ──▶ HistoryView (2-column timeline + commit/diff/snapshot viewer)
        │
        │ fetch (no-store)
        ▼
Next.js Route Handlers (web/src/app/api/v/[vault]/history/*)
├── GET /status
├── GET /commits
├── GET /commits/[sha]
├── GET /diff
└── GET /snapshot  ──▶ reuses lib/obsidian/parser.ts (parseMarkdown + sanitize)
        │
        ▼
Server Git Engine (web/src/lib/git/*)
├── validate.ts    (SHA, filePath, dotfile & traversal guards)
├── runner.ts      (execFile("git", ...), sanitized env, repo boundary check)
├── diff-parser.ts (unified diff → structured hunks/lines)
└── history.ts     (status, listCommits, getCommitFiles, getFileDiff, getFileAtCommit)
```

---

## 3. Backend Git Engine (`web/src/lib/git/`)

All Git access is isolated in `web/src/lib/git/` as pure Node.js server modules with zero external Git dependencies.

### 3.1 `types.ts`
Defines shared TypeScript interfaces:
- `GitRepoStatus`: `{ isGitRepo: boolean; hasCommits: boolean; headSha?: string; branch?: string }`
- `GitCommitSummary`: `{ sha: string; shortSha: string; parentShas: string[]; subject: string; authorName: string; authorDate: string; filePathAtCommit?: string }`
- `GitCommitDetail`: extends `GitCommitSummary` with `body: string`
- `GitFileStatus`: `"A" | "M" | "D" | "R" | "C"`
- `GitChangedFile`: `{ path: string; oldPath?: string; status: GitFileStatus; additions: number | null; deletions: number | null; isBinary: boolean }`
- `DiffLine`: `{ type: "context" | "add" | "del"; oldLineNumber: number | null; newLineNumber: number | null; content: string }`
- `DiffHunk`: `{ header: string; oldStart: number; oldLines: number; newStart: number; newLines: number; lines: DiffLine[] }`
- `GitFileDiff`: `{ fromSha: string; toSha: string; filePath: string; oldFilePath?: string; isBinary: boolean; tooLarge: boolean; additions: number; deletions: number; hunks: DiffHunk[] }`
- `GitFileSnapshot`:
  - `{ kind: "text"; sha: string; filePath: string; content: string; sizeBytes: number }`
  - `{ kind: "binary"; sha: string; filePath: string; sizeBytes: number }`
  - `{ kind: "too-large"; sha: string; filePath: string; sizeBytes: number }`

### 3.2 `validate.ts`
Strict input validation before any argument reaches `git`:
- **`validateRef(ref: string)`**: accepts `"HEAD"` or lowercase/uppercase hex SHA matching `/^[0-9a-fA-F]{7,40}$/` (normalized to lowercase except `"HEAD"`). Rejects ranges (`..`), rev expressions (`HEAD~1`), flags (`--...`), and whitespace.
- **`normalizeGitPath(rawPath: string)`**:
  - Rejects empty strings, null bytes (`\0`), backslashes or leading `/`, drive prefixes, `.` or `..` segments, and any segment starting with `.` (blocks `.obsidian/`, `.git/`, `.trash/`, and all dotfiles).
  - Normalizes to NFC POSIX relative paths.
- **`isHiddenGitPath(filePath: string)`**: returns `true` if any `/` or `\` separated segment starts with `.` (used to filter all Git output).

### 3.3 `runner.ts`
Safe wrapper around `node:child_process.execFile("git", ...)`:
- Never invokes a shell (`shell: false`).
- Always prepends `["-c", "core.quotepath=false", "--no-pager"]` so UTF-8/Vietnamese paths are emitted verbatim rather than octal-escaped.
- Strips ambient Git environment variables (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`) from the child `env` so external env vars cannot redirect Git outside the vault.
- Enforces `timeout: 10_000` ms and `maxBuffer: 4 * 1024 * 1024` (4 MB).
- **Standalone repo boundary check (`assertVaultGitRepo(vaultDir)`):**
  - Runs `git rev-parse --show-toplevel` with `cwd: vaultDir`.
  - Resolves both `vaultDir` and the reported top-level directory via `fs.realpath(...)` and compares them (case-insensitively on `process.platform === "win32"`).
  - If they do **not** match (for example, `knowledge/demo` has no `.git` of its own and Git walked up to the parent `obsidian-web` repo), the vault is treated as **not a Git repository** (`isGitRepo: false`).
  - If `git` binary is missing (`ENOENT`), gracefully returns `isGitRepo: false` instead of crashing.

### 3.4 `diff-parser.ts`
Pure parser converting `git diff --no-color --unified=3` stdout into `DiffHunk[]` + `additions` / `deletions` counts, plus binary detection (`Binary files ... differ` / `GIT binary patch`). Handles `\ No newline at end of file` markers cleanly without corrupting line numbers.

### 3.5 `history.ts`
Read-only query functions built on `runner.ts` and `validate.ts`:
- **Empty tree constant:** `EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"` — used as `fromSha` when diffing a root commit (which has no parent).
- **Size limit constant:** `MAX_CONTENT_BYTES = 512 * 1024` (512 KB) for diffs and snapshots.
- **`getRepoStatus(vaultDir)`**:
  - Checks `assertVaultGitRepo(vaultDir)`. If false, returns `{ isGitRepo: false, hasCommits: false }`.
  - Runs `git rev-parse --verify HEAD` (if non-zero → `{ isGitRepo: true, hasCommits: false }`).
  - Runs `git symbolic-ref --short HEAD` (falling back to detached HEAD short SHA) for `branch`.
- **`listCommits(vaultDir, { filePath?, limit = 30, skip = 0, query? })`**:
  - Clamps `limit` to `[1, 100]`, `skip >= 0`. Requests `limit + 1` commits to compute `hasMore` accurately without an extra count query.
  - Uses NUL/RS delimited `--format` (`%H`, `%h`, `%P`, `%s`, `%an`, `%aI`) so commit subjects containing pipes/tabs/quotes parse unambiguously.
  - If `query` is provided: passes `--fixed-strings --regexp-ignore-case --grep=<query>` so search matches commit subjects and bodies safely without regex injection.
  - **Vault-wide mode (no `filePath`):** appends `-- . ":(exclude).*" ":(exclude)*/.*"` so Git itself skips commits that only modified `.obsidian/` or other dotfiles, keeping pagination exact.
  - **Per-file mode (`filePath` provided):** passes `--follow --name-only -- <filePath>` so renames are tracked across history and each commit records `filePathAtCommit` (the file's actual path at that commit, needed when viewing snapshots or diffs from before a rename).
- **`getCommitDetail(vaultDir, sha, fromSha?)`**:
  - Fetches commit metadata (`%H`, `%h`, `%P`, `%s`, `%b`, `%an`, `%aI`) via `git show -s`.
  - When `fromSha` is omitted: fetches files changed by `sha` using `git diff-tree --no-commit-id -r --root -M -m --first-parent --numstat -z <sha>` combined with `--name-status -z`.
  - When `fromSha` is provided (for `A ↔ B` or `commit → HEAD` in vault-wide mode): fetches files changed between `fromSha` and `sha` using `git diff -M --numstat -z <fromSha> <sha>` combined with `--name-status -z`.
  - Filters out any entry where `isHiddenGitPath(path)` (and for renames, where both `oldPath` and `path` are hidden).
- **`getFileDiff(vaultDir, { filePath, fromSha?, toSha, oldFilePath? })`**:
  - If `fromSha` is omitted: resolves `toSha`'s first parent via `git rev-list --parents -n 1 <toSha>`; if none (root commit), uses `EMPTY_TREE_SHA`.
  - Checks if `oldFilePath` (when renamed between commits) differs from `filePath`: runs `git diff --no-color --unified=3 --no-ext-diff <fromSha>:<oldPath> <toSha>:<newPath>` when both paths exist, or `git diff --no-color --unified=3 --no-ext-diff -M <fromSha> <toSha> -- <paths>` when added/deleted.
  - If diff output exceeds `MAX_CONTENT_BYTES`, returns `{ tooLarge: true, hunks: [], ... }`.
- **`getFileAtCommit(vaultDir, sha, filePath)`**:
  - Checks blob size first via `git cat-file -s <sha>:<filePath>`. If > `MAX_CONTENT_BYTES`, returns `{ kind: "too-large", sizeBytes }`.
  - Reads raw buffer via `git cat-file -p <sha>:<filePath>`.
  - Detects binary content by scanning the first 8 KB for NUL bytes (`0x00`). If binary, returns `{ kind: "binary", sizeBytes }`.
  - Otherwise decodes UTF-8 and returns `{ kind: "text", content, sizeBytes }`.

---

## 4. API Routes & Snapshot Rendering (`web/src/app/api/v/[vault]/history/`)

All routes follow Obsidian Lens Next.js 16.5 conventions:
- **No segment config exports** (`runtime`, `dynamic`) due to `cacheComponents: true`.
- Resolve vault via `vaultFromRouteParam(vault)` + `resolveVaultDir(vaultName)`; return `vaultNotFoundResponse()` (404 JSON) for unknown vaults.
- All responses set `Cache-Control: no-store`.
- Consistent error responses:
  - `400 { error: "..." }` — invalid `sha`, invalid `file` path, or hidden/dotfile path.
  - `404 { error: "Vault not found" }` — unknown vault.
  - `404 { error: "Vault is not a Git repository" }` — non-git vault (except `/status`, which returns `200 { isGitRepo: false, hasCommits: false }`).
  - `404 { error: "Commit or file not found" }` — missing commit or file at that commit.

### Endpoints

| Method & Path | Query / Params | Response (200 JSON) |
|---|---|---|
| `GET /api/v/[vault]/history/status` | — | `GitRepoStatus` |
| `GET /api/v/[vault]/history/commits` | `file?`, `limit?`, `skip?`, `q?` | `{ commits: GitCommitSummary[], hasMore: boolean }` |
| `GET /api/v/[vault]/history/commits/[sha]` | `sha`, `from?` | `{ commit: GitCommitDetail, files: GitChangedFile[] }` |
| `GET /api/v/[vault]/history/diff` | `file`, `to`, `from?`, `oldFile?` | `GitFileDiff` |
| `GET /api/v/[vault]/history/snapshot` | `file`, `sha` | See Snapshot response below |

### Snapshot Rendering (`/snapshot`)
1. Calls `getFileAtCommit(vaultDir, sha, filePath)`.
2. If `kind === "binary"` or `kind === "too-large"`, returns it directly.
3. If `filePath.toLowerCase().endsWith(".md")`:
   - Parses frontmatter via `gray-matter` (`data` → `frontmatter`, `content` → markdown body).
   - Loads the current `VaultIndex` via `getVaultIndex(vaultName)` so wiki-links, embeds, and relative assets resolve against the vault.
   - Renders HTML via `parseMarkdown(body, vaultIndex, { vault: vaultName, sourceFilePath: filePath })` (which includes GFM, wiki-links, callouts, KaTeX, Shiki, and `sanitizeRenderedHtml`).
   - Returns `{ kind: "markdown", sha, filePath, frontmatter, html, sizeBytes }`.
4. Otherwise (`.canvas`, `.json`, `.txt`, etc.):
   - Returns `{ kind: "text", sha, filePath, content, sizeBytes }`.

---

## 5. UI/UX & Workspace Integration

### 5.1 Non-Git Vault Behavior (Strict)
A client hook `useGitHistoryStatus(vault)` (`web/src/components/history/use-git-history-status.ts`) fetches `/api/v/[vault]/history/status` per vault (mirroring `useAgentAvailability`).
When `!status.isGitRepo` (including while loading):
- **Ribbon:** History button is not rendered.
- **MobileHeader:** History button is not rendered.
- **Keyboard shortcut (`Ctrl/Cmd+Shift+H`):** disabled (no-op).
- **RightSidebar:** `History` tab trigger & panel are not rendered; if persisted `rightPanelTab === "history"`, it falls back to `"outline"`.
- **WorkspaceShell / TabBar:** `__history__` tab is never shown; if `historyViewActive` was true (e.g., after switching from a Git vault to a non-Git vault), it automatically deactivates.

### 5.2 Workspace Store (`web/src/stores/workspace-store.ts`)
- Add `HISTORY_TAB_SLUG = "__history__"`.
- Extend `WorkspaceTab.kind` to `"note" | "graph" | "history"`.
- Extend `RightPanelTab` to `"outline" | "graph" | "backlinks" | "outgoing" | "tags" | "history" | "chat"`.
- Add state & actions:
  - `historyViewActive: boolean` (not persisted across reloads, reset on `switchVault` and when activating a note or global graph tab).
  - `historyTarget: HistoryTarget | null` where `HistoryTarget = { scope: "vault" | "file"; filePath?: string; commitSha?: string; compareFromSha?: string }`.
  - `openHistoryTab(target?: HistoryTarget)` — opens/focuses the `__history__` tab, deactivates `globalGraphActive`, and sets `historyTarget`.
  - `setHistoryViewActive(active: boolean)` — toggles history main view (coordinated with `TabBar` and `WorkspaceShell`, mirroring `globalGraphActive`).

### 5.3 Entry Points
1. **Ribbon (desktop)** & **MobileHeader (mobile):** `History` icon button (`lucide-react` `History`), tooltip `"Git history (Ctrl/Cmd + Shift + H)"`, opens `openHistoryTab({ scope: "vault" })`.
2. **Right Sidebar (`file-history-sidebar.tsx`):**
   - Tab icon `History` with tooltip `"File history"`.
   - When a note is active (`currentNote.filePath`), loads recent commits for that file (`limit=20`).
   - Displays each commit as a compact item (subject, short SHA, author, relative date).
   - Clicking a commit calls `openHistoryTab({ scope: "file", filePath: currentNote.filePath, commitSha: commit.sha })`.
   - Header includes a `"Full history / Compare"` button that opens `openHistoryTab({ scope: "file", filePath: currentNote.filePath })`.
   - When no note is active, shows an empty prompt with a button to open vault-wide history.

### 5.4 Main History View (`web/src/components/history/`)
Component breakdown:
- `history-view.tsx` — orchestrates scope (`vault` vs `file`), search query (debounced 300ms), commit pagination, selected commit, compare mode (`A ↔ B`), selected file, and view mode (`diff` vs `snapshot`).
  - **Top toolbar:**
    - Scope segmented toggle: **All vault** | **File** (when in file scope, shows file path chip + clear button to return to vault-wide).
    - Search input (filters commit messages).
    - Branch badge (e.g., `main`).
  - **2-column responsive layout:**
    - Desktop (`md+`): left column (~320px, scrollable) for `CommitList`; right column (flex-1) for `CommitDetail`.
    - Mobile (`< md`): shows `CommitList` by default; selecting a commit switches to `CommitDetail` with a `"← Commits"` back button.
- `commit-list.tsx` — renders the commit timeline, `"Load more"` button when `hasMore`, and a `"Compare 2 commits"` toggle button:
  - In normal mode: clicking a commit selects it (`parent → commit`).
  - In compare mode (`A ↔ B`): users pick two commits from the list (with clear badges `From` / `To`). Because commits are ordered newest-first, the older commit is automatically assigned as `fromSha` and the newer as `toSha`.
- `commit-detail.tsx` — right-pane detail container:
  - Commit header: subject, full body (if present), author, formatted timestamp, short SHA with copy button, and `"Open current note"` button (when the selected file exists in the current vault index).
  - Changed files bar (shown in vault-wide mode, or in `A ↔ B` mode): lists all non-hidden files with status badge (`A` green, `M` amber, `D` red, `R` blue) and `+add/-del` counts; auto-selects the first file.
  - Viewer toolbar:
    - **Compare mode selector:** `Parent → Commit` | `Commit → Current` | `A ↔ B` (active when 2 commits are chosen in compare mode).
    - **View mode selector:** `Diff` (with `Unified` / `Split` toggle on desktop) | `Snapshot`.
- `diff-viewer.tsx` — renders `GitFileDiff`:
  - Supports **Unified** view (old line #, new line #, sign, content) and **Split** (side-by-side) view on wide screens.
  - Handles `isBinary`, `tooLarge`, and empty-diff states cleanly.
  - Uses semantic Tailwind classes compatible with both light and dark themes.
- `snapshot-viewer.tsx` — renders `GitFileSnapshot`:
  - For `kind === "markdown"`: renders `NoteProperties` (when frontmatter has keys) + `NoteProse` (using the sanitized HTML) inside a read-only banner indicating `"Snapshot at <shortSha>"`.
  - For `kind === "text"`: renders a scrollable monospace `<pre><code>` block.
  - For `kind === "binary"` / `kind === "too-large"`: renders an informative card with file path and byte size.
  - When the selected file was deleted at `toSha` (`status === "D"`): shows a clear `"File deleted in this commit"` notice with a button to view the snapshot at `fromSha` (the previous version).

---

## 6. Security & Edge Cases

| Scenario | Handling |
|---|---|
| **Path traversal / option injection** | `validateRef` strictly enforces hex SHA / `HEAD`; `normalizeGitPath` rejects `..`, absolute paths, NUL, and dotfiles; all commands use `execFile` (no shell) with `--` separator. |
| **Vault without `.git` inside parent repo** | `assertVaultGitRepo` verifies `realpath(git rev-parse --show-toplevel) === realpath(vaultDir)`. Parent repo history is never leaked. |
| **Dotfiles / `.obsidian/`** | Excluded at both query time (Git pathspec exclusions) and result parsing (`isHiddenGitPath`), and rejected with `400` if explicitly requested. |
| **Root commit (no parent)** | `getFileDiff` uses Git empty tree SHA (`4b825dc642cb6eb9a060e54bf8d69288fbee4904`). |
| **Renamed files** | Per-file `listCommits` uses `--follow` and records `filePathAtCommit`; `getFileDiff` passes `oldFile` when comparing across a rename. |
| **Deleted files** | Still viewable in historical commits (diff shows full deletion; snapshot at parent commit works; `"Open current note"` button is hidden when file is not in current vault). |
| **Unicode / Vietnamese filenames** | `-c core.quotepath=false` + NFC normalization ensures Vietnamese filenames display and query accurately on Windows and POSIX. |
| **Binary or large files (> 512 KB)** | Checked via `git cat-file -s` and NUL-byte sniff before decoding; returns structured `binary` / `too-large` response without blowing memory. |
| **Empty Git repo (initialized, 0 commits)** | `status` returns `{ isGitRepo: true, hasCommits: false }`; History UI shows a clean empty state ("No commits yet"). |
| **HTML safety in Markdown snapshots** | Passed through the existing `parseMarkdown` + `sanitizeRenderedHtml` pipeline (no raw unescaped HTML injection). |

---

## 7. Testing Strategy

All tests run via Vitest from `web/` (`npm test`) without touching `knowledge/`:

1. **Backend Git Engine (`web/tests/lib/git/` — Node environment):**
   - `validate.test.ts`: valid/invalid SHAs, option injection attempts, path traversal, `.obsidian/` and nested dotfiles, Unicode paths.
   - `diff-parser.test.ts`: multi-hunk unified diffs, line number tracking, root-commit additions, deletions, binary markers, no-newline markers.
   - `history.test.ts`: creates real temporary Git repos in `os.tmpdir()` via `git init` + commits covering:
     - Non-git folder inside a parent git repo → `isGitRepo: false`.
     - Empty git repo → `isGitRepo: true, hasCommits: false`.
     - Root commit diff, normal edits, file rename (`--follow`), file deletion, Vietnamese filename.
     - Commits touching only `.obsidian/workspace.json` are excluded from vault-wide timeline; mixed commits hide `.obsidian/` files.
     - `parent → commit`, `commit → HEAD`, and `A ↔ B` diffs.
     - Text, binary, and oversized file snapshots.
2. **API Routes (`web/tests/app/api/v/[vault]/history/` — Node environment):**
   - Tests for `status`, `commits`, `commits/[sha]`, `diff`, and `snapshot` routes covering `200`, `400` (invalid SHA/path/dotfile), `404` (unknown vault, non-git vault, missing commit/file), `Cache-Control: no-store`, and Markdown snapshot rendering.
3. **Store & UI Components (`web/tests/stores/` & `web/tests/components/history/` — `// @vitest-environment jsdom`):**
   - `workspace-store`: opening/closing `__history__` tab, `historyTarget`, `rightPanelTab: "history"`, `switchVault` reset.
   - Non-git vault hiding: Ribbon, RightSidebar, and WorkspaceShell render zero history controls when `isGitRepo: false`.
   - `diff-viewer.test.tsx`: Unified and Split rendering, binary/too-large states.
   - `history-view.test.tsx`: vault-wide vs per-file toggle, switching between Diff and Snapshot, and `Parent → Commit` / `Commit → Current` / `A ↔ B` compare workflows.
