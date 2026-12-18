"use client";

import { FileCode, FileWarning, History, Loader2, Trash2 } from "lucide-react";
import { NoteProse } from "@/components/obsidian/note-prose";
import { NoteProperties } from "@/components/obsidian/note-properties";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { GitSnapshotApiResponse } from "@/lib/git/types";

export interface SnapshotViewerProps {
  snapshot: GitSnapshotApiResponse | null;
  deletedInCommit?: boolean;
  fromSha?: string;
  onViewPreviousVersion?: () => void;
  loading?: boolean;
  error?: string | null;
}

const NON_TEXT_META: Record<
  "binary" | "too-large",
  { title: string; description: string }
> = {
  binary: {
    title: "Binary file",
    description: "Binary preview is not available for this file.",
  },
  "too-large": {
    title: "File too large to preview",
    description: "This file exceeds the maximum preview size.",
  },
};

function formatBytes(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"] as const;
  let value = sizeBytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const formatted =
    unitIndex === 0
      ? String(Math.round(value))
      : String(Number(value.toFixed(1)));
  return `${formatted} ${units[unitIndex]}`;
}

/**
 * Renders a historical file snapshot at a specific commit: Obsidian Markdown
 * via NoteProperties + NoteProse, raw text inside `<pre><code>`, binary/too-large
 * metadata cards, or a deletion notice with quick navigation to the previous version.
 */
export function SnapshotViewer({
  snapshot,
  deletedInCommit,
  fromSha,
  onViewPreviousVersion,
  loading,
  error,
}: SnapshotViewerProps) {
  if (deletedInCommit) {
    return (
      <Card className="items-start gap-3 p-4">
        <div className="flex items-center gap-2 text-foreground">
          <Trash2 className="size-4 text-rose-600 dark:text-rose-400" />
          <p className="text-sm font-medium">File deleted in this commit</p>
        </div>
        {fromSha && (
          <p className="text-xs text-muted-foreground">
            Last existed prior to this commit (at{" "}
            <span className="font-mono">{fromSha.slice(0, 7)}</span>).
          </p>
        )}
        {onViewPreviousVersion && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onViewPreviousVersion}
          >
            View previous version
          </Button>
        )}
      </Card>
    );
  }

  if (loading) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" />
        <span>Loading snapshot…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        {error}
      </div>
    );
  }

  if (!snapshot) {
    return (
      <Card className="items-center justify-center py-8 text-center">
        <FileCode className="size-5 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          Select a file to view its snapshot
        </p>
      </Card>
    );
  }

  const shortSha = snapshot.sha.slice(0, 7);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <History className="size-3.5 text-muted-foreground" />
          <span className="font-medium text-foreground">
            {`Snapshot at ${shortSha}`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="truncate font-mono text-muted-foreground">
            {snapshot.filePath}
          </span>
          <Badge variant="secondary">{formatBytes(snapshot.sizeBytes)}</Badge>
        </div>
      </div>

      {snapshot.kind === "markdown" && (
        <div className="flex flex-col gap-4">
          <NoteProperties frontmatter={snapshot.frontmatter} notes={[]} />
          <NoteProse
            html={snapshot.html}
            idPrefix={`snapshot-${snapshot.sha}-${snapshot.filePath}`}
          />
        </div>
      )}

      {snapshot.kind === "text" && (
        <pre className="overflow-x-auto rounded-lg border border-border bg-muted/30 p-4 font-mono text-xs leading-relaxed text-foreground">
          <code>{snapshot.content}</code>
        </pre>
      )}

      {(snapshot.kind === "binary" || snapshot.kind === "too-large") && (
        <Card className="gap-3 p-4">
          <div className="flex items-center gap-2">
            <FileWarning className="size-4 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">
              {NON_TEXT_META[snapshot.kind].title}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            {NON_TEXT_META[snapshot.kind].description}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">File</dt>
            <dd className="truncate font-mono text-foreground">
              {snapshot.filePath}
            </dd>
            <dt className="text-muted-foreground">Size</dt>
            <dd className="font-mono text-foreground">
              {formatBytes(snapshot.sizeBytes)}
            </dd>
          </dl>
        </Card>
      )}
    </div>
  );
}
