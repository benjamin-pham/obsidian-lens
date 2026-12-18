"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, GitBranch, History, Search, X } from "lucide-react";
import { cn } from "cn";
import {
  CommitDetail,
  type HistoryCompareMode,
  type HistoryDiffLayout,
  type HistoryViewMode,
} from "@/components/history/commit-detail";
import { CommitList } from "@/components/history/commit-list";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { useVault } from "@/components/obsidian/vault-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  GitChangedFile,
  GitCommitDetail,
  GitCommitSummary,
  GitFileDiff,
  GitRepoStatus,
  GitSnapshotApiResponse,
} from "@/lib/git/types";
import type { NoteSummary } from "@/lib/obsidian/types";
import { type HistoryTarget, useWorkspaceStore } from "@/stores/workspace-store";

const COMMITS_PAGE_SIZE = 30;
const SEARCH_DEBOUNCE_MS = 300;

type CommitDetailPayload = { commit: GitCommitDetail; files: GitChangedFile[] };

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

async function fetchHistoryJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body?.error === "string" && body.error.length > 0) {
        message = body.error;
      }
    } catch {
      // Non-JSON error response; fall back to status code.
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

function orderCommitPair(
  commits: GitCommitSummary[],
  firstSha: string,
  secondSha: string,
): { olderSha: string; newerSha: string } {
  const idxA = commits.findIndex((c) => c.sha === firstSha);
  const idxB = commits.findIndex((c) => c.sha === secondSha);
  if (idxA !== -1 && idxB !== -1) {
    // `commits` is newest-first, so a larger index is older.
    return idxA > idxB
      ? { olderSha: firstSha, newerSha: secondSha }
      : { olderSha: secondSha, newerSha: firstSha };
  }

  const commitA = commits.find((c) => c.sha === firstSha);
  const commitB = commits.find((c) => c.sha === secondSha);
  const timeA = commitA ? Date.parse(commitA.authorDate) : 0;
  const timeB = commitB ? Date.parse(commitB.authorDate) : 0;
  return timeA <= timeB
    ? { olderSha: firstSha, newerSha: secondSha }
    : { olderSha: secondSha, newerSha: firstSha };
}

function buildCommitsQueryUrl(
  vault: string,
  scope: "vault" | "file",
  fileFilter: string | null,
  query: string,
  skip: number,
): string {
  const params = new URLSearchParams({
    limit: String(COMMITS_PAGE_SIZE),
    skip: String(skip),
  });
  if (scope === "file" && fileFilter) {
    params.set("file", fileFilter);
  }
  const trimmed = query.trim();
  if (trimmed) {
    params.set("q", trimmed);
  }
  return `/api/v/${encodeURIComponent(vault)}/history/commits?${params.toString()}`;
}

function serializeHistoryTarget(vault: string, target: HistoryTarget | null): string {
  if (!target) return `${vault}:default`;
  return [
    vault,
    target.scope,
    target.filePath ?? "",
    target.commitSha ?? "",
    target.compareFromSha ?? "",
  ].join(":");
}

interface HistoryViewContentProps {
  vault: string;
  status: GitRepoStatus;
  notes: NoteSummary[];
  historyTarget: HistoryTarget | null;
  onOpenCurrentNote: () => void;
}

function HistoryViewContent({
  vault,
  status,
  notes,
  historyTarget,
  onOpenCurrentNote,
}: HistoryViewContentProps) {
  const [scope, setScope] = useState<"vault" | "file">(() =>
    historyTarget?.scope === "file" && historyTarget.filePath ? "file" : "vault",
  );
  const [fileFilter, setFileFilter] = useState<string | null>(() =>
    historyTarget?.scope === "file" ? (historyTarget.filePath ?? null) : null,
  );
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [commitsState, setCommitsState] = useState<{
    queryKey: string;
    commits: GitCommitSummary[];
    hasMore: boolean;
    error: string | null;
  }>({
    queryKey: "",
    commits: [],
    hasMore: false,
    error: null,
  });
  const [loadingMoreForKey, setLoadingMoreForKey] = useState<string | null>(null);

  const [compareMode, setCompareMode] = useState<HistoryCompareMode>(() =>
    historyTarget?.compareFromSha && historyTarget?.commitSha ? "range" : "parent",
  );
  const [selectedSha, setSelectedSha] = useState<string | null>(
    () => historyTarget?.commitSha ?? null,
  );
  const [rangeFromSha, setRangeFromSha] = useState<string | null>(
    () => historyTarget?.compareFromSha ?? null,
  );
  const [rangeToSha, setRangeToSha] = useState<string | null>(() =>
    historyTarget?.compareFromSha ? (historyTarget?.commitSha ?? null) : null,
  );
  const [pendingRange, setPendingRange] = useState<{
    key: string;
    sha: string;
  } | null>(null);

  const [detailState, setDetailState] = useState<{
    url: string;
    data: CommitDetailPayload | null;
    error: string | null;
  }>({
    url: "",
    data: null,
    error: null,
  });

  const [manualFileSelection, setManualFileSelection] = useState<{
    detailUrl: string;
    path: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<HistoryViewMode>("diff");
  const [diffLayout, setDiffLayout] = useState<HistoryDiffLayout>("unified");
  const [viewingPreviousVersion, setViewingPreviousVersion] = useState(false);

  const [diffState, setDiffState] = useState<{
    url: string;
    data: GitFileDiff | null;
    error: string | null;
  }>({
    url: "",
    data: null,
    error: null,
  });

  const [snapshotState, setSnapshotState] = useState<{
    url: string;
    data: GitSnapshotApiResponse | null;
    error: string | null;
  }>({
    url: "",
    data: null,
    error: null,
  });

  const [mobilePane, setMobilePane] = useState<"list" | "detail">("list");

  const commitsAbortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      commitsAbortRef.current?.abort();
    };
  }, []);

  // Debounce commit message search query (300ms).
  useEffect(() => {
    if (searchInput === debouncedQuery) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
      setPendingRange(null);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedQuery]);

  const commitsQueryKey =
    status.isGitRepo && status.hasCommits
      ? buildCommitsQueryUrl(vault, scope, fileFilter, debouncedQuery, 0)
      : "";
  const pendingRangeSha =
    pendingRange?.key === commitsQueryKey ? pendingRange.sha : null;

  const isCurrentCommits =
    commitsQueryKey !== "" && commitsState.queryKey === commitsQueryKey;
  const commits = useMemo(
    () => (isCurrentCommits ? commitsState.commits : []),
    [isCurrentCommits, commitsState.commits],
  );
  const hasMore = isCurrentCommits ? commitsState.hasMore : false;
  const commitsError = isCurrentCommits ? commitsState.error : null;
  const commitsLoading = commitsQueryKey !== "" && !isCurrentCommits;
  const loadingMore =
    loadingMoreForKey !== null && loadingMoreForKey === commitsQueryKey;

  // Fetch initial commits page when repo is ready or filters change.
  useEffect(() => {
    commitsAbortRef.current?.abort();
    if (!commitsQueryKey) return;

    const controller = new AbortController();
    commitsAbortRef.current = controller;

    fetchHistoryJson<{ commits: GitCommitSummary[]; hasMore: boolean }>(
      commitsQueryKey,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setCommitsState({
          queryKey: commitsQueryKey,
          commits: data.commits,
          hasMore: data.hasMore,
          error: null,
        });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setCommitsState({
          queryKey: commitsQueryKey,
          commits: [],
          hasMore: false,
          error: err instanceof Error ? err.message : "Failed to load commits",
        });
      });

    return () => {
      controller.abort();
    };
  }, [commitsQueryKey]);

  const handleLoadMore = useCallback(() => {
    if (!commitsQueryKey || loadingMore || !hasMore) return;

    commitsAbortRef.current?.abort();
    const controller = new AbortController();
    commitsAbortRef.current = controller;
    const requestKey = commitsQueryKey;
    setLoadingMoreForKey(requestKey);

    const nextPageUrl = buildCommitsQueryUrl(
      vault,
      scope,
      fileFilter,
      debouncedQuery,
      commits.length,
    );

    fetchHistoryJson<{ commits: GitCommitSummary[]; hasMore: boolean }>(
      nextPageUrl,
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setCommitsState((prev) => {
          if (prev.queryKey !== requestKey) return prev;
          const seen = new Set(prev.commits.map((c) => c.sha));
          const additions = data.commits.filter((c) => !seen.has(c.sha));
          return {
            ...prev,
            commits: [...prev.commits, ...additions],
            hasMore: data.hasMore,
            error: null,
          };
        });
        setLoadingMoreForKey((prev) => (prev === requestKey ? null : prev));
      })
      .catch((err) => {
        setLoadingMoreForKey((prev) => (prev === requestKey ? null : prev));
        if (isAbortError(err) || controller.signal.aborted) return;
        setCommitsState((prev) =>
          prev.queryKey === requestKey
            ? {
                ...prev,
                error:
                  err instanceof Error ? err.message : "Failed to load more commits",
              }
            : prev,
        );
      });
  }, [
    commitsQueryKey,
    loadingMore,
    hasMore,
    vault,
    scope,
    fileFilter,
    debouncedQuery,
    commits.length,
  ]);

  const effectiveSelectedSha = useMemo(() => {
    if (selectedSha && commits.some((c) => c.sha === selectedSha)) {
      return selectedSha;
    }
    return commits[0]?.sha ?? null;
  }, [selectedSha, commits]);

  const activeDetailSha =
    compareMode === "range" ? rangeToSha : effectiveSelectedSha;
  const activeDetailFromSha = compareMode === "range" ? rangeFromSha : null;

  const detailUrl = useMemo(() => {
    if (
      !status.isGitRepo ||
      !status.hasCommits ||
      !activeDetailSha ||
      (compareMode === "range" && !activeDetailFromSha)
    ) {
      return null;
    }
    const base = `/api/v/${encodeURIComponent(vault)}/history/commits/${encodeURIComponent(activeDetailSha)}`;
    return activeDetailFromSha
      ? `${base}?from=${encodeURIComponent(activeDetailFromSha)}`
      : base;
  }, [
    vault,
    status.isGitRepo,
    status.hasCommits,
    compareMode,
    activeDetailSha,
    activeDetailFromSha,
  ]);

  const isCurrentDetail = detailUrl !== null && detailState.url === detailUrl;
  const detail = isCurrentDetail ? detailState.data : null;
  const detailError = isCurrentDetail ? detailState.error : null;
  const detailLoading = detailUrl !== null && !isCurrentDetail;

  // Fetch commit detail (and changed files) for the active commit or A ↔ B pair.
  useEffect(() => {
    if (!detailUrl) return;

    const controller = new AbortController();
    fetchHistoryJson<CommitDetailPayload>(detailUrl, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setDetailState({ url: detailUrl, data, error: null });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setDetailState({
          url: detailUrl,
          data: null,
          error:
            err instanceof Error ? err.message : "Failed to load commit details",
        });
      });

    return () => {
      controller.abort();
    };
  }, [detailUrl]);

  const selectedCommitSummary = useMemo(
    () => commits.find((c) => c.sha === activeDetailSha) ?? null,
    [commits, activeDetailSha],
  );
  const filePathAtCommit = selectedCommitSummary?.filePathAtCommit ?? null;

  const hasManualFileSelection = useMemo(
    () =>
      manualFileSelection !== null &&
      manualFileSelection.detailUrl === detailUrl &&
      detail !== null &&
      detail.files.some((f) => f.path === manualFileSelection.path),
    [manualFileSelection, detailUrl, detail],
  );

  const selectedFilePath = useMemo(() => {
    if (!detail || detail.files.length === 0) return null;
    if (hasManualFileSelection && manualFileSelection) {
      return manualFileSelection.path;
    }
    const preferred =
      scope === "file" ? (filePathAtCommit ?? fileFilter) : null;
    const chosen =
      (preferred
        ? detail.files.find((f) => f.path === preferred)
        : undefined) ??
      (scope === "file" && fileFilter
        ? detail.files.find((f) => f.path === fileFilter)
        : undefined) ??
      detail.files[0];
    return chosen?.path ?? null;
  }, [
    detail,
    hasManualFileSelection,
    manualFileSelection,
    scope,
    filePathAtCommit,
    fileFilter,
  ]);

  const selectedFile = useMemo(
    () => detail?.files.find((f) => f.path === selectedFilePath) ?? null,
    [detail, selectedFilePath],
  );

  const isDeletedInCommit = selectedFile?.status === "D";
  const previousVersionSha =
    compareMode === "range"
      ? (rangeFromSha ?? undefined)
      : detail?.commit.parentShas[0];

  const diffUrl = useMemo(() => {
    if (
      viewMode !== "diff" ||
      !status.isGitRepo ||
      !status.hasCommits ||
      !detail ||
      !selectedFile ||
      (compareMode === "range" && (!rangeFromSha || !rangeToSha))
    ) {
      return null;
    }

    const params = new URLSearchParams();
    if (compareMode === "current") {
      const matchesTrackedFile =
        scope === "file" &&
        fileFilter !== null &&
        (selectedFile.path === filePathAtCommit ||
          selectedFile.path === fileFilter);
      const toFile = matchesTrackedFile ? fileFilter : selectedFile.path;
      params.set("file", toFile);
      params.set("from", detail.commit.sha);
      params.set("to", "HEAD");
      if (
        matchesTrackedFile &&
        filePathAtCommit &&
        filePathAtCommit !== toFile
      ) {
        params.set("oldFile", filePathAtCommit);
      }
    } else if (compareMode === "range" && rangeFromSha && rangeToSha) {
      params.set("file", selectedFile.path);
      params.set("from", rangeFromSha);
      params.set("to", rangeToSha);
      if (selectedFile.oldPath && selectedFile.oldPath !== selectedFile.path) {
        params.set("oldFile", selectedFile.oldPath);
      }
    } else {
      params.set("file", selectedFile.path);
      params.set("to", detail.commit.sha);
      if (selectedFile.oldPath && selectedFile.oldPath !== selectedFile.path) {
        params.set("oldFile", selectedFile.oldPath);
      }
    }

    return `/api/v/${encodeURIComponent(vault)}/history/diff?${params.toString()}`;
  }, [
    vault,
    viewMode,
    status.isGitRepo,
    status.hasCommits,
    detail,
    selectedFile,
    compareMode,
    rangeFromSha,
    rangeToSha,
    scope,
    fileFilter,
    filePathAtCommit,
  ]);

  const isCurrentDiff = diffUrl !== null && diffState.url === diffUrl;
  const diff = isCurrentDiff ? diffState.data : null;
  const diffError = isCurrentDiff ? diffState.error : null;
  const diffLoading = diffUrl !== null && !isCurrentDiff;

  // Fetch diff when in Diff view mode.
  useEffect(() => {
    if (!diffUrl) return;

    const controller = new AbortController();
    fetchHistoryJson<GitFileDiff>(diffUrl, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setDiffState({ url: diffUrl, data, error: null });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setDiffState({
          url: diffUrl,
          data: null,
          error: err instanceof Error ? err.message : "Failed to load diff",
        });
      });

    return () => {
      controller.abort();
    };
  }, [diffUrl]);

  const snapshotUrl = useMemo(() => {
    if (
      viewMode !== "snapshot" ||
      !status.isGitRepo ||
      !status.hasCommits ||
      !detail
    ) {
      return null;
    }

    if (isDeletedInCommit && !viewingPreviousVersion) {
      return null;
    }

    const targetSha =
      isDeletedInCommit && viewingPreviousVersion
        ? previousVersionSha
        : detail.commit.sha;
    const targetFile =
      isDeletedInCommit && viewingPreviousVersion
        ? (selectedFile?.oldPath ?? selectedFile?.path)
        : selectedFile?.path ?? (scope === "file" ? (filePathAtCommit ?? fileFilter) : undefined);

    if (!targetSha || !targetFile) {
      return null;
    }

    const params = new URLSearchParams({
      file: targetFile,
      sha: targetSha,
    });
    return `/api/v/${encodeURIComponent(vault)}/history/snapshot?${params.toString()}`;
  }, [
    vault,
    viewMode,
    status.isGitRepo,
    status.hasCommits,
    detail,
    isDeletedInCommit,
    viewingPreviousVersion,
    previousVersionSha,
    selectedFile,
    scope,
    filePathAtCommit,
    fileFilter,
  ]);

  const isCurrentSnapshot =
    snapshotUrl !== null && snapshotState.url === snapshotUrl;
  const snapshot = isCurrentSnapshot ? snapshotState.data : null;
  const snapshotError = isCurrentSnapshot ? snapshotState.error : null;
  const snapshotLoading = snapshotUrl !== null && !isCurrentSnapshot;

  // Fetch snapshot when in Snapshot view mode.
  useEffect(() => {
    if (!snapshotUrl) return;

    const controller = new AbortController();
    fetchHistoryJson<GitSnapshotApiResponse>(snapshotUrl, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSnapshotState({ url: snapshotUrl, data, error: null });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setSnapshotState({
          url: snapshotUrl,
          data: null,
          error: err instanceof Error ? err.message : "Failed to load snapshot",
        });
      });

    return () => {
      controller.abort();
    };
  }, [snapshotUrl]);

  const handleToggleCompareMode = useCallback((enabled: boolean) => {
    setViewingPreviousVersion(false);
    setRangeFromSha(null);
    setRangeToSha(null);
    setPendingRange(null);
    setCompareMode(enabled ? "range" : "parent");
  }, []);

  const handleChangeCompareMode = useCallback(
    (mode: HistoryCompareMode) => {
      setViewingPreviousVersion(false);
      if (mode === "range") {
        if (compareMode !== "range") {
          setRangeFromSha(null);
          setRangeToSha(null);
          setPendingRange(null);
          setCompareMode("range");
        }
        return;
      }
      setCompareMode(mode);
      setRangeFromSha(null);
      setRangeToSha(null);
      setPendingRange(null);
      setSelectedSha((prev) => prev ?? rangeToSha ?? commits[0]?.sha ?? null);
    },
    [compareMode, rangeToSha, commits],
  );

  const handleSelectCommit = useCallback(
    (commit: GitCommitSummary) => {
      setViewingPreviousVersion(false);
      if (compareMode !== "range") {
        setSelectedSha(commit.sha);
        setMobilePane("detail");
        return;
      }

      if (!pendingRangeSha) {
        setPendingRange({ key: commitsQueryKey, sha: commit.sha });
        setRangeFromSha(null);
        setRangeToSha(null);
        return;
      }

      if (pendingRangeSha === commit.sha) {
        return;
      }

      const { olderSha, newerSha } = orderCommitPair(
        commits,
        pendingRangeSha,
        commit.sha,
      );
      setRangeFromSha(olderSha);
      setRangeToSha(newerSha);
      setPendingRange(null);
      setSelectedSha(newerSha);
      setMobilePane("detail");
    },
    [compareMode, pendingRangeSha, commits, commitsQueryKey],
  );

  const handleSelectFile = useCallback(
    (file: GitChangedFile) => {
      setViewingPreviousVersion(false);
      if (detailUrl) {
        setManualFileSelection({ detailUrl, path: file.path });
      }
    },
    [detailUrl],
  );

  const handleClearFileFilter = useCallback(() => {
    setScope("vault");
    setFileFilter(null);
    setPendingRange(null);
    setViewingPreviousVersion(false);
  }, []);

  const targetFilePath = historyTarget?.filePath ?? null;
  const handleRestoreFileFilter = useCallback(() => {
    if (!targetFilePath) return;
    setScope("file");
    setFileFilter(targetFilePath);
    setPendingRange(null);
    setViewingPreviousVersion(false);
  }, [targetFilePath]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <History className="size-4 text-muted-foreground" />
            <span>History</span>
          </div>

          {status.branch && (
            <Badge variant="outline" className="gap-1 font-mono">
              <GitBranch className="size-3" />
              <span>{status.branch}</span>
            </Badge>
          )}

          {status.isGitRepo && status.hasCommits && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant={scope === "vault" ? "secondary" : "ghost"}
                aria-pressed={scope === "vault"}
                onClick={handleClearFileFilter}
              >
                All vault
              </Button>

              {scope === "file" && fileFilter ? (
                <Badge variant="secondary" className="gap-1 pr-1 font-mono">
                  <FileText className="size-3" />
                  <span className="max-w-48 truncate">{fileFilter}</span>
                  <button
                    type="button"
                    aria-label="Clear file filter"
                    onClick={handleClearFileFilter}
                    className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                  >
                    <X className="size-3" />
                  </button>
                </Badge>
              ) : (
                targetFilePath && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={handleRestoreFileFilter}
                  >
                    <FileText className="size-3" />
                    <span className="max-w-40 truncate">{targetFilePath}</span>
                  </Button>
                )
              )}
            </div>
          )}
        </div>

        {status.isGitRepo && status.hasCommits && (
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search commits…"
              aria-label="Search commits"
              className="h-7 pl-8 text-xs"
            />
          </div>
        )}
      </header>

      {!status.isGitRepo ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Card className="max-w-sm items-center gap-2 p-6 text-center">
            <History className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">
              Git history unavailable
            </p>
            <p className="text-xs text-muted-foreground">
              Initialize a Git repository in this vault to browse file history.
            </p>
          </Card>
        </div>
      ) : !status.hasCommits ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <Card className="max-w-sm items-center gap-2 p-6 text-center">
            <History className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">No commits yet</p>
            <p className="text-xs text-muted-foreground">
              Make an initial commit in this vault to view file history.
            </p>
          </Card>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside
            className={cn(
              "min-h-0 w-full flex-col border-border md:flex md:w-80 md:shrink-0 md:border-r",
              mobilePane === "list" ? "flex flex-1 md:flex-none" : "hidden",
            )}
          >
            <CommitList
              commits={commits}
              loading={commitsLoading}
              loadingMore={loadingMore}
              hasMore={hasMore}
              error={commitsError}
              compareModeEnabled={compareMode === "range"}
              selectedSha={effectiveSelectedSha}
              rangeFromSha={rangeFromSha}
              rangeToSha={rangeToSha}
              pendingRangeSha={pendingRangeSha}
              onSelectCommit={handleSelectCommit}
              onToggleCompareMode={handleToggleCompareMode}
              onLoadMore={handleLoadMore}
            />
          </aside>

          <section
            className={cn(
              "min-h-0 min-w-0 flex-1 flex-col",
              mobilePane === "detail" ? "flex" : "hidden md:flex",
            )}
          >
            <CommitDetail
              detail={detail}
              detailLoading={detailLoading}
              detailError={detailError}
              selectedFilePath={selectedFilePath}
              onSelectFile={handleSelectFile}
              notes={notes}
              scope={scope}
              activeFileFilter={fileFilter}
              onOpenCurrentNote={onOpenCurrentNote}
              compareMode={compareMode}
              rangeFromSha={rangeFromSha}
              onChangeCompareMode={handleChangeCompareMode}
              viewMode={viewMode}
              onChangeViewMode={(mode) => {
                setViewingPreviousVersion(false);
                setViewMode(mode);
              }}
              diffLayout={diffLayout}
              onChangeDiffLayout={setDiffLayout}
              diff={diff}
              diffLoading={diffLoading}
              diffError={diffError}
              snapshot={snapshot}
              snapshotLoading={snapshotLoading}
              snapshotError={snapshotError}
              deletedInCommit={isDeletedInCommit && !viewingPreviousVersion}
              previousVersionSha={previousVersionSha}
              onViewPreviousVersion={
                previousVersionSha
                  ? () => setViewingPreviousVersion(true)
                  : undefined
              }
              onBackToList={() => setMobilePane("list")}
            />
          </section>
        </div>
      )}
    </div>
  );
}

/**
 * Full-workspace Git history viewer supporting vault-wide and per-file commit logs,
 * 2-commit range comparisons, unified/split diffs, and historical note snapshots.
 */
export function HistoryView({ notes }: { notes: NoteSummary[] }) {
  const vault = useVault();
  const status = useGitHistoryStatus(vault);
  const historyTarget = useWorkspaceStore((s) => s.historyTarget);
  const setHistoryViewActive = useWorkspaceStore((s) => s.setHistoryViewActive);
  const targetKey = serializeHistoryTarget(vault, historyTarget);

  return (
    <HistoryViewContent
      key={targetKey}
      vault={vault}
      status={status}
      notes={notes}
      historyTarget={historyTarget}
      onOpenCurrentNote={() => setHistoryViewActive(false)}
    />
  );
}
