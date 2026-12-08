"use client";

import { useTheme } from "next-themes";
import {
  GitFork,
  Moon,
  PanelLeft,
  PanelRight,
  Search,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useMounted } from "@/lib/use-mounted";
import { cn } from "cn";

/**
 * Desktop vertical icon bar (Obsidian Ribbon) for toggling sidebars, search, graph, and theme.
 */
export function Ribbon() {
  const mounted = useMounted();
  const { resolvedTheme, setTheme } = useTheme();

  const leftSidebarOpen = useWorkspaceStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen);
  const toggleLeftSidebar = useWorkspaceStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar);
  const setCommandOpen = useWorkspaceStore((s) => s.setCommandOpen);
  const globalGraphActive = useWorkspaceStore((s) => s.globalGraphActive);
  const openGlobalGraphTab = useWorkspaceStore((s) => s.openGlobalGraphTab);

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
                onClick={toggleLeftSidebar}
                aria-label="Toggle file explorer"
                aria-pressed={mounted ? leftSidebarOpen : undefined}
                className={cn(
                  mounted &&
                    leftSidebarOpen &&
                    "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              />
            }
          >
            <PanelLeft className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Toggle file explorer</TooltipContent>
        </Tooltip>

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
      </div>

      <div className="flex flex-col items-center gap-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={toggleRightSidebar}
                aria-label="Toggle right sidebar"
                aria-pressed={mounted ? rightSidebarOpen : undefined}
                className={cn(
                  mounted &&
                    rightSidebarOpen &&
                    "bg-sidebar-accent text-sidebar-accent-foreground",
                )}
              />
            }
          >
            <PanelRight className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Toggle right sidebar</TooltipContent>
        </Tooltip>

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
