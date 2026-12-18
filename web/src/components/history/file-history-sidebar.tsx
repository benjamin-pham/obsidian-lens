"use client";

import { useEffect, useMemo, useState } from "react";
import { GitCommitHorizontal, History, Loader2 } from "lucide-react";
import { formatCommitDate } from "@/components/history/commit-list";
import { useVault } from "@/components/obsidian/vault-context";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { GitCommitSummary } from "@/lib/git/types";
import { useWorkspaceStore } from "@/stores/workspace-store";

const SIDEBAR_COMMIT_LIMIT = 20;

export interface FileHistorySidebarProps {
  filePath?: string | null;
  onNavigate?: () => void;
}

interface SidebarCommitsState {
  url: string;
  commits: GitCommitSummary[];
  error: string | null;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/**
 * Compact per-file Git commit history panel for the right sidebar.
 */
export function FileHistorySidebar({ filePath, onNavigate }: FileHistorySidebarProps) {
  const vault = useVault();
  const openHistoryTab = useWorkspaceStore((s) => s.openHistoryTab);
  const [state, setState] = useState<SidebarCommitsState>({
    url: "",
    commits: [],
    error: null,
  });

  const commitsUrl = useMemo(() => {
    if (!vault || !filePath) return null;
    const params = new URLSearchParams({
      file: filePath,
      limit: String(SIDEBAR_COMMIT_LIMIT),
    });
    return `/api/v/${encodeURIComponent(vault)}/history/commits?${params.toString()}`;
  }, [vault, filePath]);

  useEffect(() => {
    if (!commitsUrl) return;

    const controller = new AbortController();
    fetch(commitsUrl, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to load file history (${res.status})`);
        }
        return (await res.json()) as { commits?: GitCommitSummary[] };
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({
          url: commitsUrl,
          commits: Array.isArray(data.commits) ? data.commits : [],
          error: null,
        });
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setState({
          url: commitsUrl,
          commits: [],
          error: err instanceof Error ? err.message : "Failed to load file history",
        });
      });

    return () => {
      controller.abort();
    };
  }, [commitsUrl]);

  if (!filePath) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
        <History className="size-5 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">
          Open a note to view its commit history.
        </p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            openHistoryTab({ scope: "vault" });
            onNavigate?.();
          }}
        >
          Open vault history
        </Button>
      </div>
    );
  }

  const isCurrent = commitsUrl !== null && state.url === commitsUrl;
  const loading = commitsUrl !== null && !isCurrent;
  const commits = isCurrent ? state.commits : [];
  const error = isCurrent ? state.error : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-2.5 py-2">
        <span className="truncate font-mono text-[11px] text-muted-foreground" title={filePath}>
          {filePath}
        </span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="shrink-0"
          onClick={() => {
            openHistoryTab({ scope: "file", filePath });
            onNavigate?.();
          }}
        >
          Full history / Compare
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        {loading ? (
          <div
            role="status"
            className="flex items-center gap-2 px-3 py-6 text-xs text-muted-foreground"
          >
            <Loader2 className="size-3.5 animate-spin" />
            <span>Loading history…</span>
          </div>
        ) : error ? (
          <div role="alert" className="px-3 py-4 text-xs text-destructive">
            {error}
          </div>
        ) : commits.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted-foreground">
            No commits for this file
          </p>
        ) : (
          <div role="list" className="divide-y divide-sidebar-border/60 p-1">
            {commits.map((commit) => (
              <div key={commit.sha} role="listitem">
                <button
                  type="button"
                  onClick={() => {
                    openHistoryTab({
                      scope: "file",
                      filePath,
                      commitSha: commit.sha,
                    });
                    onNavigate?.();
                  }}
                  className="flex w-full flex-col gap-1 rounded-md px-2 py-2 text-left transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                >
                  <span className="line-clamp-2 text-xs font-medium text-sidebar-foreground">
                    {commit.subject}
                  </span>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <GitCommitHorizontal className="size-3" />
                      {commit.shortSha}
                    </span>
                    <span className="truncate">{commit.authorName}</span>
                    <span>{formatCommitDate(commit.authorDate)}</span>
                  </div>
                </button>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
