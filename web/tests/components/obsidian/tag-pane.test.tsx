/**
 * @vitest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { TagPane } from "@/components/obsidian/tag-pane";
import { useWorkspaceStore } from "@/stores/workspace-store";

describe("TagPane", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      leftSidebarOpen: false,
      leftPanelTab: "files",
      searchQuery: "",
    });
  });

  it("renders hierarchical tags with counts, toggles sort order, and opens tag search on click", () => {
    render(
      <TagPane
        tagTree={[
          {
            name: "alpha",
            fullTag: "alpha",
            count: 1,
            children: [],
          },
          {
            name: "dev",
            fullTag: "dev",
            count: 3,
            children: [
              { name: "nextjs", fullTag: "dev/nextjs", count: 2, children: [] },
            ],
          },
        ]}
      />
    );

    expect(screen.getByText("#alpha")).toBeTruthy();
    expect(screen.getByText("#dev")).toBeTruthy();
    expect(screen.getByText("#nextjs")).toBeTruthy();

    const sortBtn = screen.getByRole("button", { name: /sort/i });
    fireEvent.click(sortBtn);

    const tagButtons = screen
      .getAllByRole("button")
      .filter((btn) => btn.textContent?.includes("#"));
    expect(tagButtons[0].textContent).toContain("#dev");

    fireEvent.click(screen.getByRole("button", { name: /#nextjs/i }));
    const state = useWorkspaceStore.getState();
    expect(state.leftSidebarOpen).toBe(true);
    expect(state.leftPanelTab).toBe("search");
    expect(state.searchQuery).toBe("tag:#dev/nextjs");
  });
});
