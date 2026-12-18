"use client";

import { useTheme } from "next-themes";
import { GitFork, History, Moon, PanelLeft, PanelRight, Search, Sun } from "lucide-react";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { VaultSwitcher } from "@/components/layout/vault-switcher";
import { useVault } from "@/components/obsidian/vault-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";

export interface MobileHeaderProps {
  currentTitle: string;
  onOpenLeft: () => void;
  onOpenRight: () => void;
}

/**
 * Mobile-only (< 768px) top bar with drawer triggers, current note title, search, and theme toggle.
 */
export function MobileHeader({
  currentTitle,
  onOpenLeft,
  onOpenRight,
}: MobileHeaderProps) {
  const vault = useVault();
  const mounted = useMounted();
  const { resolvedTheme, setTheme } = useTheme();
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const openGlobalGraphTab = useWorkspaceStore((s) => s.openGlobalGraphTab);
  const historyViewActive = useWorkspaceStore((s) => s.historyViewActive);
  const openHistoryTab = useWorkspaceStore((s) => s.openHistoryTab);
  const { isGitRepo } = useGitHistoryStatus(vault);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <header className="md:hidden sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/95 px-2 backdrop-blur-xs">
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onOpenLeft}
        aria-label="Open file explorer"
      >
        {/* Same icon as the desktop tab-bar toggle (PanelRight mirrors it on the right). */}
        <PanelLeft className="size-4" />
      </Button>

      <VaultSwitcher className="max-w-28 shrink-0" />

      <span className="min-w-0 flex-1 truncate text-center text-sm font-medium">
        {currentTitle}
      </span>

      <div className="flex items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => openGlobalGraphTab()}
          aria-label="Open graph view"
        >
          <GitFork className="size-4" />
        </Button>

        {isGitRepo && (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => openHistoryTab({ scope: "vault" })}
            aria-label="Git history"
            aria-pressed={mounted ? historyViewActive : undefined}
          >
            <History className="size-4" />
          </Button>
        )}

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => setCommandOpen(true)}
          aria-label="Search notes"
        >
          <Search className="size-4" />
        </Button>

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => setTheme(isDark ? "light" : "dark")}
          aria-label="Toggle color theme"
        >
          {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onOpenRight}
          aria-label="Open outline and backlinks"
        >
          <PanelRight className="size-4" />
        </Button>
      </div>
    </header>
  );
}
