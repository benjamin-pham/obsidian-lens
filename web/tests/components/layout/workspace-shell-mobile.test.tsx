/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
      searchOpenNonce: 0,
      globalGraphActive: false,
      openTabs: [{ slug: "index", title: "Home" }],
      activeNoteContext: {
        currentNote: {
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
        },
        headings: [],
        backlinks: [],
        unlinkedMentions: [],
        outgoingLinks: [],
      },
    });
  });

  it("opens the mobile left drawer on openSearchWithQuery", () => {
    render(
      <WorkspaceShell
        vault="demo"
        vaults={[{ name: "demo" }]}
        tree={[]}
        notes={[{ slug: "index", title: "Home", tags: [], aliases: [], excerpt: "" }]}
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

  it("opens Global Graph from mobile header and returns to note via Back to note", () => {
    render(
      <WorkspaceShell
        vault="demo"
        vaults={[{ name: "demo" }]}
        tree={[]}
        notes={[{ slug: "index", title: "Home", tags: [], aliases: [], excerpt: "" }]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div>Body</div>
      </WorkspaceShell>
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Open graph view" })[0]);
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("mock-graph")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(false);
  });

  it("renders the vault switcher in the mobile header", () => {
    render(
      <WorkspaceShell
        vault="demo"
        vaults={[{ name: "demo" }]}
        tree={[]}
        notes={[{ slug: "index", title: "Home", tags: [], aliases: [], excerpt: "" }]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div>Body</div>
      </WorkspaceShell>
    );
    const header = document.querySelector("header") as HTMLElement;
    expect(within(header).getByRole("button", { name: /demo/ })).toBeTruthy();
  });
});
