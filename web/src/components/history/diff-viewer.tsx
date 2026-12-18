"use client";

import { Fragment } from "react";
import { cn } from "cn";
import { FileCode, FileWarning, Loader2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { DiffHunk, DiffLine, GitFileDiff } from "@/lib/git/types";

export interface SplitDiffRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

export interface DiffViewerProps {
  diff: GitFileDiff | null;
  layout: "unified" | "split";
  loading?: boolean;
  error?: string | null;
}

const LINE_STYLES: Record<
  DiffLine["type"],
  { row: string; indicator: string; symbol: string }
> = {
  add: {
    row: "bg-emerald-500/10 text-emerald-950 dark:bg-emerald-500/15 dark:text-emerald-200",
    indicator: "text-emerald-700 dark:text-emerald-400",
    symbol: "+",
  },
  del: {
    row: "bg-rose-500/10 text-rose-950 dark:bg-rose-500/15 dark:text-rose-200",
    indicator: "text-rose-700 dark:text-rose-400",
    symbol: "-",
  },
  context: {
    row: "text-foreground",
    indicator: "text-muted-foreground",
    symbol: "",
  },
};

/**
 * Align adjacent deletion and addition runs side-by-side for split diff view.
 */
export function pairSplitRows(lines: DiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.type === "context") {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }

    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].type === "del") {
      dels.push(lines[i]);
      i += 1;
    }
    while (i < lines.length && lines[i].type === "add") {
      adds.push(lines[i]);
      i += 1;
    }

    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k += 1) {
      rows.push({
        left: dels[k] ?? null,
        right: adds[k] ?? null,
      });
    }
  }

  return rows;
}

function StatusCard({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <Card className="items-center justify-center py-8 text-center">
      <div className="text-muted-foreground">{icon}</div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </Card>
  );
}

function SplitSideCells({
  line,
  side,
}: {
  line: DiffLine | null;
  side: "left" | "right";
}) {
  if (!line) {
    return (
      <>
        <td className="w-11 select-none border-r border-border/50 bg-muted/30 px-2 py-0.5 text-right text-muted-foreground" />
        <td className="w-5 select-none bg-muted/30 px-1 py-0.5 text-center" />
        <td
          className={cn(
            "w-1/2 bg-muted/30 px-2 py-0.5",
            side === "left" && "border-r border-border",
          )}
        />
      </>
    );
  }

  const lineNumber = side === "left" ? line.oldLineNumber : line.newLineNumber;
  const style = LINE_STYLES[line.type];

  return (
    <>
      <td
        className={cn(
          "w-11 select-none border-r border-border/50 px-2 py-0.5 text-right text-muted-foreground",
          style.row,
        )}
      >
        {lineNumber ?? ""}
      </td>
      <td
        className={cn(
          "w-5 select-none px-1 py-0.5 text-center font-semibold",
          style.row,
          style.indicator,
        )}
      >
        {style.symbol}
      </td>
      <td
        className={cn(
          "w-1/2 px-2 py-0.5 whitespace-pre",
          style.row,
          side === "left" && "border-r border-border",
        )}
      >
        {line.content}
      </td>
    </>
  );
}

function UnifiedHunkRows({ hunk }: { hunk: DiffHunk }) {
  return (
    <Fragment>
      <tr className="border-y border-border/70 bg-muted/50 text-muted-foreground">
        <td colSpan={4} className="px-3 py-1 font-mono text-xs">
          {hunk.header}
        </td>
      </tr>
      {hunk.lines.map((line, index) => {
        const style = LINE_STYLES[line.type];
        return (
          <tr
            key={`${hunk.header}-${index}`}
            data-line-type={line.type}
            className={style.row}
          >
            <td className="w-11 select-none border-r border-border/50 px-2 py-0.5 text-right text-muted-foreground">
              {line.oldLineNumber ?? ""}
            </td>
            <td className="w-11 select-none border-r border-border/50 px-2 py-0.5 text-right text-muted-foreground">
              {line.newLineNumber ?? ""}
            </td>
            <td
              className={cn(
                "w-5 select-none px-1 py-0.5 text-center font-semibold",
                style.indicator,
              )}
            >
              {style.symbol}
            </td>
            <td className="px-2 py-0.5 whitespace-pre">{line.content}</td>
          </tr>
        );
      })}
    </Fragment>
  );
}

function SplitHunkRows({ hunk }: { hunk: DiffHunk }) {
  const rows = pairSplitRows(hunk.lines);
  return (
    <Fragment>
      <tr className="border-y border-border/70 bg-muted/50 text-muted-foreground">
        <td colSpan={6} className="px-3 py-1 font-mono text-xs">
          {hunk.header}
        </td>
      </tr>
      {rows.map((row, index) => (
        <tr key={`${hunk.header}-split-${index}`} data-split-row={index}>
          <SplitSideCells line={row.left} side="left" />
          <SplitSideCells line={row.right} side="right" />
        </tr>
      ))}
    </Fragment>
  );
}

/**
 * Renders a Git file diff in unified or split (side-by-side) layout,
 * handling binary, oversized, empty, loading, and error states.
 */
export function DiffViewer({ diff, layout, loading, error }: DiffViewerProps) {
  if (loading) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-6 text-sm text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin" />
        <span>Loading diff…</span>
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

  if (!diff) {
    return (
      <StatusCard
        icon={<FileCode className="size-5" />}
        title="No diff selected"
      />
    );
  }

  if (diff.isBinary) {
    return (
      <StatusCard
        icon={<FileWarning className="size-5" />}
        title="Binary file"
        description={`${diff.filePath} — text diff is not available.`}
      />
    );
  }

  if (diff.tooLarge) {
    return (
      <StatusCard
        icon={<FileWarning className="size-5" />}
        title="Diff too large to display"
        description={`${diff.filePath} exceeds the diff display limit.`}
      />
    );
  }

  if (diff.hunks.length === 0) {
    const renamedFrom =
      diff.oldFilePath && diff.oldFilePath !== diff.filePath
        ? `Renamed from ${diff.oldFilePath}`
        : undefined;
    return (
      <StatusCard
        icon={<FileCode className="size-5" />}
        title="No text changes"
        description={renamedFrom}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2" data-diff-layout={layout}>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
        <span className="truncate font-mono font-medium text-foreground">
          {diff.oldFilePath && diff.oldFilePath !== diff.filePath
            ? `${diff.oldFilePath} → ${diff.filePath}`
            : diff.filePath}
        </span>
        <span className="flex items-center gap-2 font-mono">
          <span className="text-emerald-700 dark:text-emerald-400">
            +{diff.additions}
          </span>
          <span className="text-rose-700 dark:text-rose-400">
            -{diff.deletions}
          </span>
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full border-collapse font-mono text-xs leading-5">
          <tbody>
            {diff.hunks.map((hunk, hunkIdx) =>
              layout === "unified" ? (
                <UnifiedHunkRows
                  key={`${hunk.oldStart}-${hunk.newStart}-${hunkIdx}`}
                  hunk={hunk}
                />
              ) : (
                <SplitHunkRows
                  key={`${hunk.oldStart}-${hunk.newStart}-${hunkIdx}`}
                  hunk={hunk}
                />
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
