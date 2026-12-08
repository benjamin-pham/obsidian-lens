/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabBar } from "@/components/layout/tab-bar";
import { useWorkspaceStore } from "@/stores/workspace-store";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

describe("TabBar", () => {
  beforeEach(() => {
    pushMock.mockReset();
    useWorkspaceStore.setState({
      openTabs: [
        { slug: "alpha", title: "Alpha" },
        { slug: "beta", title: "Beta" },
        { slug: "deleted-note", title: "Deleted" },
      ],
      historyStack: ["alpha", "beta"],
      historyIndex: 1,
      splitNoteSlug: null,
      globalGraphActive: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders valid tabs, handles Back/Forward, Pin/Unpin, Close active tab, and Split Right", () => {
    render(
      <TabBar
        currentSlug="beta"
        currentTitle="Beta"
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
          { slug: "beta", title: "Beta", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    expect(screen.getByText("Alpha")).toBeTruthy();
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.queryByText("Deleted")).toBeNull();

    // Back button navigates to alpha
    const backBtn = screen.getByRole("button", { name: "Go back" });
    const forwardBtn = screen.getByRole("button", { name: "Go forward" });
    expect((backBtn as HTMLButtonElement).disabled).toBe(false);
    expect((forwardBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(backBtn);
    expect(pushMock).toHaveBeenCalledWith("/notes/alpha");
    pushMock.mockClear();

    // Pin alpha -> hides its close button
    fireEvent.click(screen.getByRole("button", { name: "Pin Alpha" }));
    expect(useWorkspaceStore.getState().openTabs[0].pinned).toBe(true);
    expect(screen.queryByRole("button", { name: "Close Alpha" })).toBeNull();

    // Close active beta -> navigates to valid neighbor alpha (NOT deleted-note)
    fireEvent.click(screen.getByRole("button", { name: "Close Beta" }));
    expect(pushMock).toHaveBeenCalledWith("/notes/alpha");
    expect(pushMock).not.toHaveBeenCalledWith("/notes/deleted-note");

    // Split Right toggles splitNoteSlug
    fireEvent.click(screen.getByRole("button", { name: "Split right" }));
    expect(useWorkspaceStore.getState().splitNoteSlug).toBe("beta");
    fireEvent.click(screen.getByRole("button", { name: "Close split view" }));
    expect(useWorkspaceStore.getState().splitNoteSlug).toBeNull();
  });

  it("renders no tabs and disables split view when all tabs are closed", () => {
    useWorkspaceStore.setState({ openTabs: [] });

    render(
      <TabBar
        currentSlug="alpha"
        currentTitle="Alpha"
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    expect(screen.queryByRole("link", { name: "Alpha" })).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Split right" }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
  });

  it("closes the last tab and navigates to /", () => {
    useWorkspaceStore.setState({
      openTabs: [{ slug: "alpha", title: "Alpha" }],
    });

    render(
      <TabBar
        currentSlug="alpha"
        currentTitle="Alpha"
        notes={[
          { slug: "alpha", title: "Alpha", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Close Alpha" }));
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(pushMock).toHaveBeenCalledWith("/");
  });
});
