"use client";

import { useTheme } from "next-themes";
import {
  GitFork,
  History,
  MessageSquare,
  Moon,
  Search,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAgentAvailability } from "@/components/agent/use-agent-availability";
import { useGitHistoryStatus } from "@/components/history/use-git-history-status";
import { VaultSwitcher } from "@/components/layout/vault-switcher";
import { useVault } from "@/components/obsidian/vault-context";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";
import { cn } from "cn";

/**
 * Desktop vertical icon bar (Obsidian Ribbon) for search, graph, agent chat,
 * and — at the bottom — the vault switcher and theme toggle.
 */
export function Ribbon() {
  const vault = useVault();
  const mounted = useMounted();
  const { resolvedTheme, setTheme } = useTheme();

  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const globalGraphActive = useWorkspaceStore((s) => s.globalGraphActive);
  const openGlobalGraphTab = useWorkspaceStore((s) => s.openGlobalGraphTab);
  const historyViewActive = useWorkspaceStore((s) => s.historyViewActive);
  const openHistoryTab = useWorkspaceStore((s) => s.openHistoryTab);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const rightPanelTab = useWorkspaceStore((s) => s.rightPanelTab);
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar);
  const setRightPanelTab = useWorkspaceStore((s) => s.setRightPanelTab);
  const { enabled: agentEnabled } = useAgentAvailability();
  const { isGitRepo } = useGitHistoryStatus(vault);
  const chatActive = mounted && rightSidebarOpen && rightPanelTab === "chat";
  const historyActive = mounted && isGitRepo && historyViewActive;

  const openChat = () => {
    setRightPanelTab("chat");
    if (!rightSidebarOpen) toggleRightSidebar();
  };

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <aside
      aria-label="Workspace ribbon"
      className="hidden md:flex w-11 shrink-0 flex-col items-center justify-between border-r border-border bg-sidebar py-2 text-sidebar-foreground"
    >
      <div className="flex flex-col items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setCommandOpen(true)}
                aria-label="Quick switcher"
              />
            }
          >
            <Search className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Quick switcher (Ctrl/Cmd + K)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => openGlobalGraphTab()}
                aria-label="Open graph view"
                aria-pressed={mounted ? globalGraphActive : undefined}
                className={cn(
                  mounted &&
                    globalGraphActive &&
                    "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              />
            }
          >
            <GitFork className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Open global graph (Ctrl/Cmd + G)</TooltipContent>
        </Tooltip>

        {isGitRepo && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => openHistoryTab({ scope: "vault" })}
                  aria-label="Git history"
                  aria-pressed={mounted ? historyActive : undefined}
                  className={cn(
                    historyActive &&
                      "bg-sidebar-accent text-sidebar-accent-foreground",
                  )}
                />
              }
            >
              <History className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="right">
              Git history (Ctrl/Cmd + Shift + H)
            </TooltipContent>
          </Tooltip>
        )}

        {agentEnabled && (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={openChat}
                  aria-label="Chat"
                  aria-pressed={mounted ? chatActive : undefined}
                  className={cn(
                    chatActive && "bg-sidebar-accent text-sidebar-accent-foreground",
                  )}
                />
              }
            >
              <MessageSquare className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="right">Chat</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="flex flex-col items-center gap-1">
        <VaultSwitcher variant="icon" />

        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setTheme(isDark ? "light" : "dark")}
                aria-label="Toggle color theme"
              />
            }
          >
            {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </TooltipTrigger>
          <TooltipContent side="right">
            {isDark ? "Switch to light mode" : "Switch to dark mode"}
          </TooltipContent>
        </Tooltip>
      </div>
    </aside>
  );
}
