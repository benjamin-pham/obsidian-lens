/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { useWorkspaceStore } from "@/stores/workspace-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/obsidian/graph-view", () => ({
  GraphView: () => <div data-testid="mock-graph" />,
}));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof Element.prototype.getAnimations === "undefined") {
  Element.prototype.getAnimations = () => [];
}

describe("WorkspaceShell mobile search drawer", () => {
  afterEach(() => {
    cleanup();
  });
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      leftPanelTab: "files",
      searchQuery: "",
    });
  });

  it("opens the mobile left drawer on openSearchWithQuery", () => {
    render(
      <WorkspaceShell
        tree={[]}
        notes={[]}
        currentNote={{
          slug: "index",
          filePath: "index.md",
          title: "Home",
          tags: [],
          aliases: [],
          rawContent: "",
          excerpt: "",
          frontmatter: {},
          wordCount: 0,
          charCount: 0,
        }}
        headings={[]}
        backlinks={[]}
        unlinkedMentions={[]}
        outgoingLinks={[]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div>Body</div>
      </WorkspaceShell>
    );

    expect(screen.queryByPlaceholderText("Search vault...")).toBeNull();

    act(() => {
      useWorkspaceStore.getState().openSearchWithQuery("tag:#dev");
    });

    const input = screen.getByPlaceholderText("Search vault...") as HTMLInputElement;
    expect(input.value).toBe("tag:#dev");
  });
});
