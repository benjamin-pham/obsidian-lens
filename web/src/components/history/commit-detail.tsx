"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  FileCode,
  Loader2,
} from "lucide-react";
import { cn } from "cn";
import { formatCommitDate } from "@/components/history/commit-list";
import { DiffViewer } from "@/components/history/diff-viewer";
import { SnapshotViewer } from "@/components/history/snapshot-viewer";
import { useVault } from "@/components/obsidian/vault-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type {
  GitChangedFile,
  GitCommitDetail,
  GitFileDiff,
  GitFileStatus,
  GitSnapshotApiResponse,
} from "@/lib/git/types";
import type { NoteSummary } from "@/lib/obsidian/types";
import { noteHref } from "@/lib/obsidian/url";

export type HistoryCompareMode = "parent" | "current" | "range";
export type HistoryViewMode = "diff" | "snapshot";
export type HistoryDiffLayout = "unified" | "split";

export interface CommitDetailProps {
  detail: { commit: GitCommitDetail; files: GitChangedFile[] } | null;
  detailLoading: boolean;
  detailError?: string | null;
  selectedFilePath: string | null;
  onSelectFile: (file: GitChangedFile) => void;
  notes: NoteSummary[];
  scope: "vault" | "file";
  activeFileFilter: string | null;
  onOpenCurrentNote: () => void;
  compareMode: HistoryCompareMode;
  rangeFromSha: string | null;
  onChangeCompareMode: (mode: HistoryCompareMode) => void;
  viewMode: HistoryViewMode;
  onChangeViewMode: (mode: HistoryViewMode) => void;
  diffLayout: HistoryDiffLayout;
  onChangeDiffLayout: (layout: HistoryDiffLayout) => void;
  diff: GitFileDiff | null;
  diffLoading: boolean;
  diffError?: string | null;
  snapshot: GitSnapshotApiResponse | null;
  snapshotLoading: boolean;
  snapshotError?: string | null;
  deletedInCommit?: boolean;
  previousVersionSha?: string;
  onViewPreviousVersion?: () => void;
  onBackToList?: () => void;
}

const STATUS_BADGE_STYLES: Record<GitFileStatus, string> = {
  A: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  M: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  D: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  R: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  C: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
};

const COMPARE_MODE_OPTIONS: ReadonlyArray<{
  id: HistoryCompareMode;
  label: string;
}> = [
  { id: "parent", label: "Parent → Commit" },
  { id: "current", label: "Commit → Current" },
  { id: "range", label: "A ↔ B" },
];

/**
 * Resolve a vault file path (e.g. `notes/plan.md`, `folder/index.md`, `board.canvas`)
 * to its matching `NoteSummary` entry, if the note currently exists in `notes`.
 */
export function findMatchingNote(
  filePath: string | null,
  notes: NoteSummary[],
): NoteSummary | null {
  if (!filePath) return null;
  const normalized = filePath.normalize("NFC");
  const candidates = new Set<string>([normalized]);

  if (/\.md$/i.test(normalized)) {
    const stem = normalized.replace(/\.md$/i, "");
    candidates.add(stem);
    const parts = stem.split("/");
    if (parts.length > 1 && parts[parts.length - 1].toLowerCase() === "index") {
      candidates.add(parts.slice(0, -1).join("/"));
    }
  }

  return notes.find((note) => candidates.has(note.slug.normalize("NFC"))) ?? null;
}

/**
 * Detail panel for a selected commit (or commit range), displaying metadata,
 * changed files, compare/view controls, and either DiffViewer or SnapshotViewer.
 */
export function CommitDetail({
  detail,
  detailLoading,
  detailError,
  selectedFilePath,
  onSelectFile,
  notes,
  scope,
  activeFileFilter,
  onOpenCurrentNote,
  compareMode,
  rangeFromSha,
  onChangeCompareMode,
  viewMode,
  onChangeViewMode,
  diffLayout,
  onChangeDiffLayout,
  diff,
  diffLoading,
  diffError,
  snapshot,
  snapshotLoading,
  snapshotError,
  deletedInCommit,
  previousVersionSha,
  onViewPreviousVersion,
  onBackToList,
}: CommitDetailProps) {
  const vault = useVault();
  const [copiedForSha, setCopiedForSha] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const copiedSha = copiedForSha !== null && copiedForSha === detail?.commit.sha;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopySha = async () => {
    if (!detail) return;
    const sha = detail.commit.sha;
    try {
      await navigator.clipboard?.writeText(sha);
      setCopiedForSha(sha);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedForSha((prev) => (prev === sha ? null : prev));
      }, 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  if (detailLoading) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        {onBackToList && (
          <div className="md:hidden">
            <Button type="button" variant="ghost" size="sm" onClick={onBackToList}>
              <ArrowLeft className="size-3.5" />
              <span>Back to commits</span>
            </Button>
          </div>
        )}
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" />
          <span>Loading commit details…</span>
        </div>
      </div>
    );
  }

  if (detailError) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        {onBackToList && (
          <div className="md:hidden">
            <Button type="button" variant="ghost" size="sm" onClick={onBackToList}>
              <ArrowLeft className="size-3.5" />
              <span>Back to commits</span>
            </Button>
          </div>
        )}
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {detailError}
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="flex flex-1 flex-col gap-3 p-4">
        {onBackToList && (
          <div className="md:hidden">
            <Button type="button" variant="ghost" size="sm" onClick={onBackToList}>
              <ArrowLeft className="size-3.5" />
              <span>Back to commits</span>
            </Button>
          </div>
        )}
        <Card className="items-center justify-center py-10 text-center">
          <FileCode className="size-5 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {compareMode === "range"
              ? "Select two commits in the list to compare"
              : "Select a commit to inspect changes"}
          </p>
        </Card>
      </div>
    );
  }

  const matchedNote =
    findMatchingNote(selectedFilePath, notes) ??
    (scope === "file" ? findMatchingNote(activeFileFilter, notes) : null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      {onBackToList && (
        <div className="md:hidden">
          <Button type="button" variant="ghost" size="sm" onClick={onBackToList}>
            <ArrowLeft className="size-3.5" />
            <span>Back to commits</span>
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-2 border-b border-border pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-base font-semibold text-foreground">
            {detail.commit.subject || "(no message)"}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {matchedNote && (
              <Link
                href={noteHref(vault, matchedNote.slug)}
                onClick={onOpenCurrentNote}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <span>Open current note</span>
                <ExternalLink className="size-3" />
              </Link>
            )}
            <Button
              type="button"
              variant="outline"
              size="xs"
              aria-label="Copy commit SHA"
              onClick={handleCopySha}
            >
              {copiedSha ? (
                <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="size-3" />
              )}
              <span className="font-mono">{detail.commit.shortSha}</span>
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{detail.commit.authorName}</span>
          <time dateTime={detail.commit.authorDate} title={detail.commit.authorDate}>
            {formatCommitDate(detail.commit.authorDate)}
          </time>
          {compareMode === "range" && rangeFromSha && (
            <Badge variant="outline" className="font-mono">
              {`${rangeFromSha.slice(0, 7)} → ${detail.commit.shortSha}`}
            </Badge>
          )}
        </div>

        {detail.commit.body && (
          <p className="whitespace-pre-wrap text-xs text-muted-foreground">
            {detail.commit.body}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Compare mode"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5"
        >
          {COMPARE_MODE_OPTIONS.map((option) => (
            <Button
              key={option.id}
              type="button"
              size="xs"
              variant={compareMode === option.id ? "secondary" : "ghost"}
              aria-pressed={compareMode === option.id}
              onClick={() => onChangeCompareMode(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="View mode"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5"
          >
            <Button
              type="button"
              size="xs"
              variant={viewMode === "diff" ? "secondary" : "ghost"}
              aria-pressed={viewMode === "diff"}
              onClick={() => onChangeViewMode("diff")}
            >
              Diff
            </Button>
            <Button
              type="button"
              size="xs"
              variant={viewMode === "snapshot" ? "secondary" : "ghost"}
              aria-pressed={viewMode === "snapshot"}
              onClick={() => onChangeViewMode("snapshot")}
            >
              Snapshot
            </Button>
          </div>

          {viewMode === "diff" && (
            <div
              role="group"
              aria-label="Diff layout"
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-0.5"
            >
              <Button
                type="button"
                size="xs"
                variant={diffLayout === "unified" ? "secondary" : "ghost"}
                aria-pressed={diffLayout === "unified"}
                onClick={() => onChangeDiffLayout("unified")}
              >
                Unified
              </Button>
              <Button
                type="button"
                size="xs"
                variant={diffLayout === "split" ? "secondary" : "ghost"}
                aria-pressed={diffLayout === "split"}
                onClick={() => onChangeDiffLayout("split")}
              >
                Split
              </Button>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {`Changed files (${detail.files.length})`}
        </span>
        {detail.files.length === 0 ? (
          <p className="text-xs text-muted-foreground">No changed files</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {detail.files.map((file) => {
              const isSelected = file.path === selectedFilePath;
              const label =
                file.oldPath && file.oldPath !== file.path
                  ? `${file.oldPath} → ${file.path}`
                  : file.path;

              return (
                <button
                  key={`${file.status}:${file.oldPath ?? ""}:${file.path}`}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectFile(file)}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
                    isSelected
                      ? "border-primary bg-primary/10 text-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <Badge
                    variant="secondary"
                    className={cn(
                      "h-4 rounded px-1 font-mono text-[10px]",
                      STATUS_BADGE_STYLES[file.status],
                    )}
                  >
                    {file.status}
                  </Badge>
                  <span className="truncate font-mono">{label}</span>
                  {file.isBinary ? (
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      Binary
                    </span>
                  ) : (
                    (file.additions !== null || file.deletions !== null) && (
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10px]">
                        <span className="text-emerald-700 dark:text-emerald-400">
                          {`+${file.additions ?? 0}`}
                        </span>
                        <span className="text-rose-700 dark:text-rose-400">
                          {`-${file.deletions ?? 0}`}
                        </span>
                      </span>
                    )
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {viewMode === "diff" ? (
        <DiffViewer
          diff={diff}
          layout={diffLayout}
          loading={diffLoading}
          error={diffError}
        />
      ) : (
        <SnapshotViewer
          snapshot={snapshot}
          deletedInCommit={deletedInCommit}
          fromSha={previousVersionSha}
          onViewPreviousVersion={onViewPreviousVersion}
          loading={snapshotLoading}
          error={snapshotError}
        />
      )}
    </div>
  );
}
