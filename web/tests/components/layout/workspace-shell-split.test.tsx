/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { useWorkspaceStore } from "@/stores/workspace-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/obsidian/graph-view", () => ({
  GraphView: () => <div data-testid="mock-graph" />,
}));

vi.mock("@/components/obsidian/split-pane", () => ({
  SplitPane: ({ slug }: { slug: string }) => <div data-testid="mock-split">{slug}</div>,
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

describe("WorkspaceShell desktop split preservation", () => {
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
      splitNoteSlug: null,
      openTabs: [{ slug: "alpha", title: "Alpha" }],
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

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("does not unmount #workspace-main-scroll when toggling Split View", () => {
    render(
      <WorkspaceShell
        tree={[]}
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
          { slug: "beta", title: "Beta", tags: [], aliases: [], excerpt: "" },
        ]}
        tagTree={[]}
        graph={{ nodes: [], links: [] }}
      >
        <div>Primary Content</div>
      </WorkspaceShell>
    );

    const mainBefore = document.getElementById("workspace-main-scroll");
    expect(mainBefore).not.toBeNull();

    act(() => {
      useWorkspaceStore.getState().openSplitNote("beta");
    });

    const mainAfter = document.getElementById("workspace-main-scroll");
    expect(mainAfter).toBe(mainBefore);
  });
});
