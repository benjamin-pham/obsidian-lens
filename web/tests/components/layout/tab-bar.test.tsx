/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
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
      globalGraphActive: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("renders valid tabs, handles Back/Forward, Pin/Unpin, and Close active tab", () => {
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
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/alpha");
    pushMock.mockClear();

    // Pin alpha -> hides its close button
    fireEvent.click(screen.getByRole("button", { name: "Pin Alpha" }));
    expect(useWorkspaceStore.getState().openTabs[0].pinned).toBe(true);
    expect(screen.queryByRole("button", { name: "Close Alpha" })).toBeNull();

    // Close active beta -> navigates to valid neighbor alpha (NOT deleted-note)
    fireEvent.click(screen.getByRole("button", { name: "Close Beta" }));
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/alpha");
    expect(pushMock).not.toHaveBeenCalledWith("/v/demo/notes/deleted-note");
  });

  it("renders no tabs and disables Open tabs dropdown when all tabs are closed", () => {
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
      (screen.getByRole("button", { name: "Open tabs" }) as HTMLButtonElement)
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
    expect(pushMock).toHaveBeenCalledWith("/v/demo");
  });

  it("toggles left and right sidebars from the center header", () => {
    useWorkspaceStore.setState({
      leftSidebarOpen: true,
      rightSidebarOpen: false,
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

    const leftBtn = screen.getByRole("button", { name: "Toggle left sidebar" });
    const rightBtn = screen.getByRole("button", { name: "Toggle right sidebar" });

    expect(leftBtn.getAttribute("aria-pressed")).toBe("true");
    expect(rightBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(leftBtn);
    expect(useWorkspaceStore.getState().leftSidebarOpen).toBe(false);

    fireEvent.click(rightBtn);
    expect(useWorkspaceStore.getState().rightSidebarOpen).toBe(true);
  });

  it("lists open tabs in the Obsidian dropdown, bookmarks tabs, and closes all unpinned tabs", () => {
    useWorkspaceStore.setState({
      bookmarkedSlugs: [],
      openTabs: [
        { slug: "alpha", title: "Alpha", pinned: true },
        { slug: "beta", title: "Beta" },
      ],
    });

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

    const dropdownTrigger = screen.getByRole("button", { name: "Open tabs" });
    fireEvent.click(dropdownTrigger);

    // Bookmark 2 tabs...
    const bookmarkItem = screen.getByRole("menuitem", {
      name: /Bookmark 2 tabs\.\.\./i,
    });
    fireEvent.click(bookmarkItem);
    expect(useWorkspaceStore.getState().bookmarkedSlugs).toEqual([
      "alpha",
      "beta",
    ]);

    // Re-open dropdown and switch to Alpha
    fireEvent.click(dropdownTrigger);
    const alphaMenuItem = screen.getByRole("menuitem", { name: /Alpha/i });
    const betaMenuItem = screen.getByRole("menuitem", { name: /Beta/i });
    expect(betaMenuItem.getAttribute("aria-current")).toBe("page");
    expect(alphaMenuItem.getAttribute("aria-current")).toBeNull();

    fireEvent.click(alphaMenuItem);
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/alpha");

    // Re-open dropdown and click Close all -> keeps pinned Alpha, closes Beta
    fireEvent.click(dropdownTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Close all/i }));
    expect(useWorkspaceStore.getState().openTabs).toEqual([
      { slug: "alpha", title: "Alpha", pinned: true },
    ]);
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/alpha");

    // Unpin Alpha, re-open dropdown and click Close all -> empties openTabs, closes menu & navigates to /
    fireEvent.click(screen.getByRole("button", { name: "Unpin Alpha" }));
    fireEvent.click(dropdownTrigger);
    fireEvent.click(screen.getByRole("menuitem", { name: /Close all/i }));
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
    expect(pushMock).toHaveBeenCalledWith("/v/demo");
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
