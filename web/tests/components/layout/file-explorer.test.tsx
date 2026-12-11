// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileExplorer } from "@/components/layout/file-explorer";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TreeNode } from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";

import { usePathMenuStore } from "@/stores/path-menu-store";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

const tree: TreeNode[] = [
  {
    type: "folder",
    name: "Projects",
    slug: "Projects",
    path: "Projects",
    children: [
      {
        type: "folder",
        name: "Alpha",
        slug: "Projects/Alpha",
        path: "Projects/Alpha",
        children: [{ type: "file", kind: "note", name: "Plan", slug: "Projects/Alpha/Plan", path: "Projects/Alpha/Plan.md" }],
      },
    ],
  },
  { type: "file", kind: "note", name: "Home", slug: "Home", path: "Home.md" },
];

function renderExplorer(onNavigate = vi.fn()) {
  return render(
    <VaultProvider vault="demo" vaults={[{ name: "demo" }]}>
      <TooltipProvider>
        <FileExplorer tree={tree} onNavigate={onNavigate} />
      </TooltipProvider>
    </VaultProvider>
  );
}

const collapseButton = () =>
  screen.getByRole("button", { name: "Collapse all folders" }) as HTMLButtonElement;

beforeEach(() => {
  pushMock.mockReset();
  usePathMenuStore.setState({ open: false, target: null, x: 0, y: 0 });
  usePathMenuStore.getState().setTree([]);
  act(() => useWorkspaceStore.setState({ expandedFolders: [] }));
});
afterEach(cleanup);

describe("FileExplorer collapse all", () => {
  it("is disabled when no folder is expanded", () => {
    renderExplorer();
    expect(collapseButton().disabled).toBe(true);
  });

  it("collapses every expanded folder", () => {
    act(() => useWorkspaceStore.getState().expandFolder("Projects/Alpha"));
    renderExplorer();
    expect(screen.getByText("Plan")).toBeTruthy();

    fireEvent.click(collapseButton());

    expect(useWorkspaceStore.getState().expandedFolders).toEqual([]);
    expect(screen.queryByText("Plan")).toBeNull();
    expect(collapseButton().disabled).toBe(true);
  });

  it("is disabled while a filter forces folders open", () => {
    act(() => useWorkspaceStore.getState().expandFolder("Projects"));
    renderExplorer();
    expect(collapseButton().disabled).toBe(false);

    fireEvent.change(screen.getByRole("searchbox", { name: "Filter vault files" }), {
      target: { value: "plan" },
    });
    expect(collapseButton().disabled).toBe(true);
  });
});

describe("FileExplorer path menu", () => {
  it("opens the file target using its node path without navigating", () => {
    const onNavigate = vi.fn();
    renderExplorer(onNavigate);
    expect(fireEvent.contextMenu(screen.getByRole("link", { name: "Home" }), { clientX: 12, clientY: 34 })).toBe(false);
    expect(usePathMenuStore.getState()).toMatchObject({
      open: true, x: 12, y: 34,
      target: { kind: "file", path: "Home.md", slug: "Home", title: "Home", fileKind: "note" },
    });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("right-click does not toggle folder", () => {
    const onNavigate = vi.fn();
    renderExplorer(onNavigate);
    const folder = screen.getByRole("button", { name: "Projects" });
    expect(fireEvent.contextMenu(folder)).toBe(false);
    expect(usePathMenuStore.getState()).toMatchObject({
      open: true, target: { kind: "folder", path: "Projects" },
    });
    expect(folder.getAttribute("aria-expanded")).toBe("false");
    expect(useWorkspaceStore.getState().expandedFolders).toEqual([]);
    expect(screen.queryByText("Plan")).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });
});
