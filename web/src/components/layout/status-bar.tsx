"use client";

import { useVault } from "@/components/obsidian/vault-context";
import { Columns2 } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useMounted } from "@/lib/use-mounted";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { cn } from "cn";

export interface StatusBarProps {
  backlinksCount: number;
  wordCount: number;
  charCount: number;
}

/**
 * Obsidian-style bottom status bar on desktop showing backlinks, word/char counts,
 * and readable line length toggle.
 */
export function StatusBar({
  backlinksCount,
  wordCount,
  charCount,
}: StatusBarProps) {
  const vault = useVault();
  const mounted = useMounted();
  const readableLineLength = useWorkspaceStore((s) => s.readableLineLength);
  const toggleReadableLineLength = useWorkspaceStore(
    (s) => s.toggleReadableLineLength
  );

  const isReadable = mounted ? readableLineLength : true;

  return (
    <footer
      aria-label="Workspace status bar"
      className="hidden h-6 shrink-0 items-center justify-end gap-4 border-t border-border bg-sidebar px-3 text-[11px] text-muted-foreground md:flex"
    >
      <span>{vault}</span>
      <span>{backlinksCount} backlinks</span>
      <span>{wordCount} words</span>
      <span>{charCount} characters</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={toggleReadableLineLength}
              aria-label="Toggle readable line length"
              aria-pressed={isReadable}
              className={cn(
                "inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                isReadable && "text-foreground"
              )}
            />
          }
        >
          <Columns2 className="size-3" />
          <span>{isReadable ? "Readable" : "Full width"}</span>
        </TooltipTrigger>
        <TooltipContent side="top">
          Toggle readable line length
        </TooltipContent>
      </Tooltip>
    </footer>
  );
}
