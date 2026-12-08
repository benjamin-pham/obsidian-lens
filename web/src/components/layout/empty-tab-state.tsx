"use client";

import { FileText, GitFork, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores/workspace-store";

/**
 * Obsidian-style empty state shown in the main workspace pane when all tabs are closed.
 */
export function EmptyTabState() {
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const openGlobalGraphTab = useWorkspaceStore((s) => s.openGlobalGraphTab);

  return (
    <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-xl border border-border bg-muted/40 text-muted-foreground">
        <FileText className="size-6" />
      </div>
      <h2 className="text-base font-medium text-foreground">No file is open</h2>
      <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">
        Select a note from the file explorer on the left, or use a quick action below.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setCommandOpen(true)}
          className="gap-1.5"
        >
          <Search className="size-3.5" />
          <span>Open Quick Switcher</span>
          <kbd className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
            Ctrl+K
          </kbd>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => openGlobalGraphTab()}
          className="gap-1.5"
        >
          <GitFork className="size-3.5" />
          <span>Open Graph View</span>
          <kbd className="ml-1 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
            Ctrl+G
          </kbd>
        </Button>
      </div>
    </div>
  );
}
