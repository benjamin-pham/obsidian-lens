"use client";

import { GitCommitHorizontal, GitCompare, Loader2 } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { GitCommitSummary } from "@/lib/git/types";

export interface CommitListProps {
  commits: GitCommitSummary[];
  loading: boolean;
  loadingMore?: boolean;
  hasMore: boolean;
  error?: string | null;
  compareModeEnabled: boolean;
  selectedSha: string | null;
  rangeFromSha: string | null;
  rangeToSha: string | null;
  pendingRangeSha: string | null;
  onSelectCommit: (commit: GitCommitSummary) => void;
  onToggleCompareMode: (enabled: boolean) => void;
  onLoadMore: () => void;
}

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
});

/** Format an ISO commit timestamp concisely, falling back to the raw string if invalid. */
export function formatCommitDate(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) {
    return isoDate;
  }
  return DATE_FORMATTER.format(parsed);
}

/**
 * Scrollable commit timeline with "Compare 2 commits" selection mode and "Load more" pagination.
 */
export function CommitList({
  commits,
  loading,
  loadingMore = false,
  hasMore,
  error,
  compareModeEnabled,
  selectedSha,
  rangeFromSha,
  rangeToSha,
  pendingRangeSha,
  onSelectCommit,
  onToggleCompareMode,
  onLoadMore,
}: CommitListProps) {
  const rangePrompt = pendingRangeSha
    ? "Select a second commit to complete the range"
    : !rangeFromSha || !rangeToSha
      ? "Select two commits to compare"
      : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <GitCommitHorizontal className="size-3.5" />
            <span>Commits</span>
          </span>
          <Button
            type="button"
            size="xs"
            variant={compareModeEnabled ? "secondary" : "outline"}
            aria-pressed={compareModeEnabled}
            onClick={() => onToggleCompareMode(!compareModeEnabled)}
          >
            <GitCompare className="size-3.5" />
            <span>Compare 2 commits</span>
          </Button>
        </div>
        {compareModeEnabled && rangePrompt && (
          <p className="text-[11px] text-muted-foreground">{rangePrompt}</p>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading && commits.length === 0 ? (
          <div
            role="status"
            className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground"
          >
            <Loader2 className="size-3.5 animate-spin" />
            <span>Loading commits…</span>
          </div>
        ) : error ? (
          <div role="alert" className="px-3 py-4 text-xs text-destructive">
            {error}
          </div>
        ) : commits.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            No matching commits
          </p>
        ) : (
          <div role="list" className="divide-y divide-border/60">
            {commits.map((commit) => {
              const isFrom = compareModeEnabled && commit.sha === rangeFromSha;
              const isTo = compareModeEnabled && commit.sha === rangeToSha;
              const isPending = compareModeEnabled && commit.sha === pendingRangeSha;
              const isSelected = compareModeEnabled
                ? isFrom || isTo || isPending
                : commit.sha === selectedSha;

              return (
                <div key={commit.sha} role="listitem">
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    onClick={() => onSelectCommit(commit)}
                    className={cn(
                      "flex w-full flex-col gap-1 px-3 py-2.5 text-left transition-colors hover:bg-muted/60",
                      isSelected && "bg-muted",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-xs font-medium text-foreground">
                        {commit.subject || "(no message)"}
                      </span>
                      {(isFrom || isTo || isPending) && (
                        <span className="flex shrink-0 items-center gap-1">
                          {isFrom && <Badge variant="secondary">From</Badge>}
                          {isTo && <Badge variant="default">To</Badge>}
                          {isPending && <Badge variant="outline">1st</Badge>}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                      <span className="font-mono">{commit.shortSha}</span>
                      <span className="truncate">{commit.authorName}</span>
                      <time dateTime={commit.authorDate} title={commit.authorDate}>
                        {formatCommitDate(commit.authorDate)}
                      </time>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {hasMore && (
          <div className="border-t border-border/60 p-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
