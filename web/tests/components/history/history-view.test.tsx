// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/../tests/helpers/render-in-vault";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(async () => null),
}));

import { HistoryView } from "@/components/history/history-view";
import { resetGitHistoryStatusForTests } from "@/components/history/use-git-history-status";
import type {
  GitChangedFile,
  GitCommitDetail,
  GitCommitSummary,
  GitFileDiff,
  GitRepoStatus,
  GitSnapshotApiResponse,
} from "@/lib/git/types";
import type { NoteSummary } from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";

const NOTES: NoteSummary[] = [
  {
    slug: "notes/plan",
    title: "Plan",
    tags: [],
    aliases: [],
    excerpt: "Quarterly plan",
  },
  {
    slug: "new-name",
    title: "New Name",
    tags: [],
    aliases: [],
    excerpt: "Renamed note",
  },
];

const COMMIT_1: GitCommitSummary = {
  sha: "1111111111111111111111111111111111111111",
  shortSha: "1111111",
  parentShas: ["2222222222222222222222222222222222222222"],
  subject: "Update plan milestones",
  authorName: "Alice",
  authorDate: "2026-04-02T10:00:00Z",
};

const COMMIT_2: GitCommitSummary = {
  sha: "2222222222222222222222222222222222222222",
  shortSha: "2222222",
  parentShas: ["3333333333333333333333333333333333333333"],
  subject: "Add roadmap notes",
  authorName: "Bob",
  authorDate: "2026-04-01T09:00:00Z",
};

const COMMIT_3: GitCommitSummary = {
  sha: "3333333333333333333333333333333333333333",
  shortSha: "3333333",
  parentShas: [],
  subject: "Initial vault commit",
  authorName: "Alice",
  authorDate: "2026-03-31T08:00:00Z",
};

function makeDetail(
  commit: GitCommitSummary,
  files: GitChangedFile[],
  body = "",
): { commit: GitCommitDetail; files: GitChangedFile[] } {
  return {
    commit: { ...commit, body },
    files,
  };
}

function makeDiff(filePath: string, fromSha: string, toSha: string, line = "updated"): GitFileDiff {
  return {
    fromSha,
    toSha,
    filePath,
    isBinary: false,
    tooLarge: false,
    additions: 1,
    deletions: 1,
    hunks: [
      {
        header: "@@ -1,1 +1,1 @@",
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: [
          { type: "del", oldLineNumber: 1, newLineNumber: null, content: "before" },
          { type: "add", oldLineNumber: null, newLineNumber: 1, content: line },
        ],
      },
    ],
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface MockHistoryRoutesOptions {
  status?: GitRepoStatus;
  commitsResponse?: (url: URL) => unknown;
  commitDetailResponse?: (sha: string, url: URL) => unknown;
  diffResponse?: (url: URL) => unknown;
  snapshotResponse?: (url: URL) => unknown;
}

function installFetchMock(options: MockHistoryRoutesOptions = {}) {
  const status: GitRepoStatus = options.status ?? {
    isGitRepo: true,
    hasCommits: true,
    headSha: COMMIT_1.sha,
    branch: "main",
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const url = new URL(rawUrl, "http://localhost");
    const path = url.pathname;

    if (path === "/api/v/demo/history/status") {
      return jsonResponse(status);
    }

    if (path === "/api/v/demo/history/commits") {
      if (options.commitsResponse) {
        return jsonResponse(options.commitsResponse(url));
      }
      return jsonResponse({ commits: [COMMIT_1, COMMIT_2, COMMIT_3], hasMore: false });
    }

    if (path.startsWith("/api/v/demo/history/commits/")) {
      const sha = decodeURIComponent(path.slice("/api/v/demo/history/commits/".length));
      if (options.commitDetailResponse) {
        return jsonResponse(options.commitDetailResponse(sha, url));
      }
      const match = [COMMIT_1, COMMIT_2, COMMIT_3].find((c) => c.sha === sha) ?? COMMIT_1;
      return jsonResponse(
        makeDetail(match, [
          {
            path: "notes/plan.md",
            status: "M",
            additions: 1,
            deletions: 1,
            isBinary: false,
          },
          {
            path: "notes/removed.md",
            status: "D",
            additions: 0,
            deletions: 3,
            isBinary: false,
          },
        ]),
      );
    }

    if (path === "/api/v/demo/history/diff") {
      if (options.diffResponse) {
        return jsonResponse(options.diffResponse(url));
      }
      const file = url.searchParams.get("file") ?? "notes/plan.md";
      const from = url.searchParams.get("from") ?? COMMIT_2.sha;
      const to = url.searchParams.get("to") ?? COMMIT_1.sha;
      return jsonResponse(makeDiff(file, from, to));
    }

    if (path === "/api/v/demo/history/snapshot") {
      if (options.snapshotResponse) {
        return jsonResponse(options.snapshotResponse(url));
      }
      const file = url.searchParams.get("file") ?? "notes/plan.md";
      const sha = url.searchParams.get("sha") ?? COMMIT_1.sha;
      const snapshot: GitSnapshotApiResponse = {
        kind: "markdown",
        sha,
        filePath: file,
        frontmatter: { title: "Historical Plan" },
        html: "<p>Historical snapshot body</p>",
        sizeBytes: 120,
      };
      return jsonResponse(snapshot);
    }

    throw new Error(`Unexpected fetch URL: ${rawUrl}`);
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("HistoryView", () => {
  beforeEach(() => {
    resetGitHistoryStatusForTests();
    useWorkspaceStore.setState({
      historyTarget: { scope: "vault" },
      historyViewActive: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads commits in vault-wide mode, auto-selects first commit, lists changed files, and loads diff for first file", async () => {
    const fetchMock = installFetchMock();

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("main")).toBeTruthy();
      expect(screen.getAllByText("Update plan milestones").length).toBeGreaterThan(0);
    });

    await waitFor(() => {
      expect(screen.getAllByText("notes/plan.md").length).toBeGreaterThan(0);
      expect(screen.getByText("notes/removed.md")).toBeTruthy();
      expect(screen.getByText("updated")).toBeTruthy();
    });

    const openCurrentLink = screen.getByRole("link", { name: "Open current note" });
    expect(openCurrentLink.getAttribute("href")).toBe("/v/demo/notes/notes/plan");

    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(calledUrls.some((u) => u.startsWith("/api/v/demo/history/commits?"))).toBe(true);
    expect(calledUrls).toContain(`/api/v/demo/history/commits/${COMMIT_1.sha}`);
    expect(
      calledUrls.some(
        (u) =>
          u.startsWith("/api/v/demo/history/diff?") &&
          u.includes("file=notes%2Fplan.md") &&
          u.includes(`to=${COMMIT_1.sha}`),
      ),
    ).toBe(true);
  });

  it('switches to "Commit → Current" and calls /diff with from=<sha>&to=HEAD', async () => {
    const fetchMock = installFetchMock();

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("updated")).toBeTruthy();
    });

    const currentBtn = screen.getByRole("button", { name: "Commit → Current" });
    fireEvent.click(currentBtn);

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/diff?") &&
            u.includes(`from=${COMMIT_1.sha}`) &&
            u.includes("to=HEAD"),
        ),
      ).toBe(true);
    });
  });

  it('switches to "Snapshot" and calls /snapshot?file=...&sha=... and renders the Markdown snapshot', async () => {
    const fetchMock = installFetchMock();

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("updated")).toBeTruthy();
    });

    const snapshotBtn = screen.getByRole("button", { name: "Snapshot" });
    fireEvent.click(snapshotBtn);

    await waitFor(() => {
      expect(screen.getByText("Historical snapshot body")).toBeTruthy();
      expect(screen.getByText(`Snapshot at ${COMMIT_1.shortSha}`)).toBeTruthy();
    });

    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(
      calledUrls.some(
        (u) =>
          u.startsWith("/api/v/demo/history/snapshot?") &&
          u.includes("file=notes%2Fplan.md") &&
          u.includes(`sha=${COMMIT_1.sha}`),
      ),
    ).toBe(true);
  });

  it('enables "Compare 2 commits" (A ↔ B), assigns older as from and newer as to, and requests /commits/<to>?from=<from> and /diff?from=<from>&to=<to>', async () => {
    const fetchMock = installFetchMock({
      commitDetailResponse: (sha, url) => {
        const from = url.searchParams.get("from");
        if (sha === COMMIT_1.sha && from === COMMIT_3.sha) {
          return makeDetail(COMMIT_1, [
            {
              path: "notes/plan.md",
              status: "M",
              additions: 4,
              deletions: 2,
              isBinary: false,
            },
          ]);
        }
        const match = [COMMIT_1, COMMIT_2, COMMIT_3].find((c) => c.sha === sha) ?? COMMIT_1;
        return makeDetail(match, [
          {
            path: "notes/plan.md",
            status: "M",
            additions: 1,
            deletions: 1,
            isBinary: false,
          },
        ]);
      },
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("updated")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /compare 2 commits/i }));

    // Click newer commit first, then older commit — should still assign older as `from` and newer as `to`
    fireEvent.click(screen.getByRole("button", { name: /Update plan milestones/i }));
    fireEvent.click(screen.getByRole("button", { name: /Initial vault commit/i }));

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(calledUrls).toContain(
        `/api/v/demo/history/commits/${COMMIT_1.sha}?from=${COMMIT_3.sha}`,
      );
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/diff?") &&
            u.includes(`from=${COMMIT_3.sha}`) &&
            u.includes(`to=${COMMIT_1.sha}`),
        ),
      ).toBe(true);
    });

    expect(screen.getByText("From")).toBeTruthy();
    expect(screen.getByText("To")).toBeTruthy();
  });

  it('in per-file mode with a renamed file (filePathAtCommit === "old-name.md" while filter is "new-name.md"), clicking the older commit requests /snapshot?file=old-name.md&sha=...', async () => {
    const renameCommit: GitCommitSummary = {
      sha: "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111",
      shortSha: "aaaa111",
      parentShas: ["bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222"],
      subject: "Rename note",
      authorName: "Alice",
      authorDate: "2026-04-02T10:00:00Z",
      filePathAtCommit: "new-name.md",
    };
    const olderCommit: GitCommitSummary = {
      sha: "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222",
      shortSha: "bbbb222",
      parentShas: [],
      subject: "Create original note",
      authorName: "Alice",
      authorDate: "2026-04-01T10:00:00Z",
      filePathAtCommit: "old-name.md",
    };

    useWorkspaceStore.setState({
      historyTarget: { scope: "file", filePath: "new-name.md" },
      historyViewActive: true,
    });

    const fetchMock = installFetchMock({
      commitsResponse: () => ({ commits: [renameCommit, olderCommit], hasMore: false }),
      commitDetailResponse: (sha) => {
        if (sha === renameCommit.sha) {
          return makeDetail(renameCommit, [
            {
              path: "new-name.md",
              oldPath: "old-name.md",
              status: "R",
              additions: 0,
              deletions: 0,
              isBinary: false,
            },
          ]);
        }
        return makeDetail(olderCommit, [
          {
            path: "old-name.md",
            status: "A",
            additions: 5,
            deletions: 0,
            isBinary: false,
          },
        ]);
      },
      snapshotResponse: (url) => ({
        kind: "markdown",
        sha: url.searchParams.get("sha") ?? olderCommit.sha,
        filePath: url.searchParams.get("file") ?? "old-name.md",
        frontmatter: {},
        html: "<p>Old name content</p>",
        sizeBytes: 64,
      }),
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Snapshot" })).toBeTruthy();
    });

    // Switch to Snapshot mode first
    fireEvent.click(screen.getByRole("button", { name: "Snapshot" }));

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/snapshot?") &&
            u.includes("file=new-name.md") &&
            u.includes(`sha=${renameCommit.sha}`),
        ),
      ).toBe(true);
    });

    // Now click the older commit where filePathAtCommit === "old-name.md"
    fireEvent.click(screen.getByRole("button", { name: /Create original note/i }));

    await waitFor(() => {
      expect(screen.getByText("Old name content")).toBeTruthy();
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/snapshot?") &&
            u.includes("file=old-name.md") &&
            u.includes(`sha=${olderCommit.sha}`),
        ),
      ).toBe(true);
    });
  });

  it('renders "No commits yet" without calling /commits when hasCommits is false', async () => {
    const fetchMock = installFetchMock({
      status: { isGitRepo: true, hasCommits: false, branch: "main" },
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("No commits yet")).toBeTruthy();
    });

    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(calledUrls).toEqual(["/api/v/demo/history/status"]);
  });

  it('handles deletedInCommit and "View previous version" in Snapshot mode by loading snapshot at parentShas[0]', async () => {
    const fetchMock = installFetchMock();

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("notes/removed.md")).toBeTruthy();
    });

    // Switch to Snapshot and select the deleted file
    fireEvent.click(screen.getByRole("button", { name: "Snapshot" }));
    fireEvent.click(screen.getByRole("button", { name: /notes\/removed\.md/i }));

    await waitFor(() => {
      expect(screen.getByText("File deleted in this commit")).toBeTruthy();
    });

    // Open current note should NOT be shown for a deleted file not in NOTES
    expect(screen.queryByRole("link", { name: "Open current note" })).toBeNull();

    const snapshotCallsBefore = fetchMock.mock.calls.filter(([input]) =>
      String(input).startsWith("/api/v/demo/history/snapshot"),
    );
    expect(
      snapshotCallsBefore.some(([input]) => String(input).includes("file=notes%2Fremoved.md")),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "View previous version" }));

    await waitFor(() => {
      expect(screen.getByText("Historical snapshot body")).toBeTruthy();
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/snapshot?") &&
            u.includes("file=notes%2Fremoved.md") &&
            u.includes(`sha=${COMMIT_2.sha}`),
        ),
      ).toBe(true);
    });
  });

  it("supports debounced search, Load more pagination, and clearing file filter chip", async () => {
    useWorkspaceStore.setState({
      historyTarget: { scope: "file", filePath: "notes/plan.md" },
      historyViewActive: true,
    });

    const fetchMock = installFetchMock({
      commitsResponse: (url) => {
        const skip = url.searchParams.get("skip");
        const q = url.searchParams.get("q");
        if (q === "roadmap") {
          return { commits: [COMMIT_2], hasMore: false };
        }
        if (skip === "1") {
          return { commits: [COMMIT_2], hasMore: false };
        }
        return { commits: [COMMIT_1], hasMore: true };
      },
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
    });

    // Load more appends COMMIT_2
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => {
      expect(screen.getByText("Add roadmap notes")).toBeTruthy();
    });

    // Clear file filter chip switches back to All vault
    fireEvent.click(screen.getByRole("button", { name: /clear file filter/i }));
    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      const latestCommitsCall = [...calledUrls]
        .reverse()
        .find((u) => u.startsWith("/api/v/demo/history/commits?"));
      expect(latestCommitsCall).toBeTruthy();
      expect(latestCommitsCall).not.toContain("file=");
    });

    // Debounced search (300ms)
    const searchInput = screen.getByPlaceholderText(/search commits/i);
    fireEvent.change(searchInput, { target: { value: "roadmap" } });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) => u.startsWith("/api/v/demo/history/commits?") && u.includes("q=roadmap"),
        ),
      ).toBe(true);
    });
  });

  it("resets loadingMore when filters change mid-pagination so Load more is not stuck disabled", async () => {
    useWorkspaceStore.setState({
      historyTarget: { scope: "file", filePath: "notes/plan.md" },
      historyViewActive: true,
    });

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === "string" ? input : input.toString();
      const url = new URL(rawUrl, "http://localhost");
      const path = url.pathname;

      if (path === "/api/v/demo/history/status") {
        return Promise.resolve(
          jsonResponse({
            isGitRepo: true,
            hasCommits: true,
            headSha: COMMIT_1.sha,
            branch: "main",
          }),
        );
      }

      if (path === "/api/v/demo/history/commits") {
        const skip = url.searchParams.get("skip");
        const file = url.searchParams.get("file");
        if (file === "notes/plan.md" && skip === "1") {
          // Hang until aborted by filter change
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          });
        }
        return Promise.resolve(jsonResponse({ commits: [COMMIT_1], hasMore: true }));
      }

      if (path.startsWith("/api/v/demo/history/commits/")) {
        return Promise.resolve(
          jsonResponse(
            makeDetail(COMMIT_1, [
              { path: "notes/plan.md", status: "M", additions: 1, deletions: 1, isBinary: false },
            ]),
          ),
        );
      }

      if (path === "/api/v/demo/history/diff") {
        return Promise.resolve(jsonResponse(makeDiff("notes/plan.md", COMMIT_2.sha, COMMIT_1.sha)));
      }

      return Promise.reject(new Error(`Unexpected URL: ${rawUrl}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Load more" })).toBeTruthy();
    });

    // Start Load more (hangs on skip=1)
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect((screen.getByRole("button", { name: "Loading…" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // Clear file filter mid-pagination -> aborts pending Load more and switches query key
    fireEvent.click(screen.getByRole("button", { name: /clear file filter/i }));

    await waitFor(() => {
      const loadMoreBtn = screen.getByRole("button", { name: "Load more" }) as HTMLButtonElement;
      expect(loadMoreBtn.disabled).toBe(false);
    });
  });

  it("uses manually selected changed file in Snapshot and Commit → Current views even in per-file mode", async () => {
    const olderCommit: GitCommitSummary = {
      sha: "bbbb2222bbbb2222bbbb2222bbbb2222bbbb2222",
      shortSha: "bbbb222",
      parentShas: [],
      subject: "Touch two files",
      authorName: "Alice",
      authorDate: "2026-04-01T10:00:00Z",
      filePathAtCommit: "old-name.md",
    };

    useWorkspaceStore.setState({
      historyTarget: { scope: "file", filePath: "new-name.md" },
      historyViewActive: true,
    });

    const fetchMock = installFetchMock({
      commitsResponse: () => ({ commits: [olderCommit], hasMore: false }),
      commitDetailResponse: () =>
        makeDetail(olderCommit, [
          { path: "old-name.md", status: "M", additions: 1, deletions: 0, isBinary: false },
          { path: "other.md", status: "M", additions: 2, deletions: 1, isBinary: false },
        ]),
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /other\.md/i })).toBeTruthy();
    });

    // Manually select "other.md"
    fireEvent.click(screen.getByRole("button", { name: /other\.md/i }));

    // Switch to Commit → Current
    fireEvent.click(screen.getByRole("button", { name: "Commit → Current" }));

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/diff?") &&
            u.includes("file=other.md") &&
            u.includes(`from=${olderCommit.sha}`) &&
            u.includes("to=HEAD"),
        ),
      ).toBe(true);
    });

    // Switch to Snapshot
    fireEvent.click(screen.getByRole("button", { name: "Snapshot" }));

    await waitFor(() => {
      const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
      expect(
        calledUrls.some(
          (u) =>
            u.startsWith("/api/v/demo/history/snapshot?") &&
            u.includes("file=other.md") &&
            u.includes(`sha=${olderCommit.sha}`),
        ),
      ).toBe(true);
    });
  });

  it("clears pending 1st commit in A ↔ B mode when search query or file scope changes", async () => {
    useWorkspaceStore.setState({
      historyTarget: { scope: "file", filePath: "notes/plan.md" },
      historyViewActive: true,
    });

    const fetchMock = installFetchMock({
      commitsResponse: (url) => {
        const file = url.searchParams.get("file");
        const q = url.searchParams.get("q");
        if (q === "initial") {
          return { commits: [COMMIT_3], hasMore: false };
        }
        if (file === "notes/plan.md") {
          return { commits: [COMMIT_1, COMMIT_2], hasMore: false };
        }
        return { commits: [COMMIT_1, COMMIT_2, COMMIT_3], hasMore: false };
      },
    });

    render(<HistoryView notes={NOTES} />);

    await waitFor(() => {
      expect(screen.getByText("Update plan milestones")).toBeTruthy();
    });

    // Enable A ↔ B mode and select 1st commit (COMMIT_1)
    fireEvent.click(screen.getByRole("button", { name: /compare 2 commits/i }));
    fireEvent.click(screen.getByRole("button", { name: /Update plan milestones/i }));
    expect(screen.getByText("1st")).toBeTruthy();
    expect(screen.getByText("Select a second commit to complete the range")).toBeTruthy();

    // Clearing file scope resets pending 1st commit
    fireEvent.click(screen.getByRole("button", { name: /clear file filter/i }));
    await waitFor(() => {
      expect(screen.getByText("Initial vault commit")).toBeTruthy();
    });
    expect(screen.queryByText("1st")).toBeNull();
    expect(screen.getByText("Select two commits to compare")).toBeTruthy();

    // Pick COMMIT_2 as 1st commit, then change debounced search query
    fireEvent.click(screen.getByRole("button", { name: /Add roadmap notes/i }));
    expect(screen.getByText("1st")).toBeTruthy();

    const searchInput = screen.getByPlaceholderText(/search commits/i);
    fireEvent.change(searchInput, { target: { value: "initial" } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });

    await waitFor(() => {
      expect(screen.queryByText("Add roadmap notes")).toBeNull();
      expect(screen.getByText("Initial vault commit")).toBeTruthy();
    });
    expect(screen.queryByText("1st")).toBeNull();
    expect(screen.getByText("Select two commits to compare")).toBeTruthy();

    // Clicking COMMIT_3 now starts a fresh 1st selection instead of pairing with stale COMMIT_2
    fireEvent.click(screen.getByRole("button", { name: /Initial vault commit/i }));
    expect(screen.getByText("1st")).toBeTruthy();
    expect(screen.queryByText("From")).toBeNull();
    expect(screen.queryByText("To")).toBeNull();

    const calledUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(
      calledUrls.some((u) => u.includes(`/commits/${COMMIT_2.sha}?from=${COMMIT_3.sha}`)),
    ).toBe(false);
    expect(
      calledUrls.some((u) => u.includes(`/commits/${COMMIT_3.sha}?from=${COMMIT_2.sha}`)),
    ).toBe(false);
  });
});
