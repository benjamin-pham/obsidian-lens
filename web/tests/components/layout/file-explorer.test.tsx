// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileExplorer } from "@/components/layout/file-explorer";
import { VaultProvider } from "@/components/obsidian/vault-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TreeNode } from "@/lib/obsidian/types";
import { useWorkspaceStore } from "@/stores/workspace-store";

const tree: TreeNode[] = [
  {
    type: "folder",
    name: "Projects",
    slug: "Projects",
    children: [
      {
        type: "folder",
        name: "Alpha",
        slug: "Projects/Alpha",
        children: [{ type: "file", kind: "note", name: "Plan", slug: "Projects/Alpha/Plan" }],
      },
    ],
  },
  { type: "file", kind: "note", name: "Home", slug: "Home" },
];

function renderExplorer() {
  return render(
    <VaultProvider vault="demo" vaults={[{ name: "demo" }]}>
      <TooltipProvider>
        <FileExplorer tree={tree} />
      </TooltipProvider>
    </VaultProvider>
  );
}

const collapseButton = () =>
  screen.getByRole("button", { name: "Collapse all folders" }) as HTMLButtonElement;

beforeEach(() => {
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
