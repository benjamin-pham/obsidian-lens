/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import {
  GLOBAL_GRAPH_TAB_SLUG,
  useWorkspaceStore,
} from "@/stores/workspace-store";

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
if (typeof Element.prototype.scrollIntoView === "undefined") {
  Element.prototype.scrollIntoView = () => {};
}

describe("WorkspaceShell empty tab state", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }))
    );
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      rightSidebarOpen: true,
      openTabs: [],
      splitNoteSlug: null,
      globalGraphActive: false,
      commandOpen: false,
      activeNoteContext: {
        currentNote: {
          slug: "alpha",
          filePath: "alpha.md",
          title: "Alpha",
          tags: [],
          aliases: [],
          rawContent: "",
          excerpt: "",
          frontmatter: {},
          wordCount: 10,
          charCount: 50,
        },
        headings: [],
        backlinks: [
          {
            sourceSlug: "beta",
            sourceTitle: "Beta",
            excerpt: "ref",
          },
        ],
        unlinkedMentions: [],
        outgoingLinks: [],
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders EmptyTabState instead of note content and resets StatusBar when openTabs is empty", () => {
    render(
      <WorkspaceShell
        tree={[]}
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div data-testid="note-child">Note Body</div>
      </WorkspaceShell>
    );

    expect(
      screen.getByTestId("note-child").closest(".hidden")
    ).not.toBeNull();
    expect(screen.getByText("No file is open")).toBeTruthy();
    expect(screen.getByText("0 backlinks")).toBeTruthy();
    expect(screen.getByText("0 words")).toBeTruthy();
    expect(screen.getByText("0 characters")).toBeTruthy();

    fireEvent.click(screen.getByText("Open Graph View"));
    expect(useWorkspaceStore.getState().globalGraphActive).toBe(true);
    expect(
      useWorkspaceStore
        .getState()
        .openTabs.some((t) => t.slug === GLOBAL_GRAPH_TAB_SLUG)
    ).toBe(true);
  });

  it("opens Quick Switcher from EmptyTabState", () => {
    render(
      <WorkspaceShell
        tree={[]}
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div data-testid="note-child">Note Body</div>
      </WorkspaceShell>
    );

    fireEvent.click(screen.getByText("Open Quick Switcher"));
    expect(useWorkspaceStore.getState().commandOpen).toBe(true);
  });
});
