/**
 * @vitest-environment jsdom
 */
import { fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { beforeEach, describe, expect, it } from "vitest";
import { BookmarksPanel } from "@/components/layout/bookmarks-panel";
import { useWorkspaceStore } from "@/stores/workspace-store";

describe("BookmarksPanel", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      bookmarkedSlugs: ["alpha", "deleted-note"],
    });
  });

  it("renders only existing bookmarked notes and removes a bookmark on click", () => {
    render(
      <BookmarksPanel
        notes={[
          { slug: "alpha", title: "Alpha Note", tags: [], aliases: [], excerpt: "" },
          { slug: "beta", title: "Beta Note", tags: [], aliases: [], excerpt: "" },
        ]}
        currentSlug="alpha"
      />
    );

    expect(screen.getByText("Alpha Note")).toBeTruthy();
    expect(screen.queryByText("deleted-note")).toBeNull();

    const removeBtn = screen.getByRole("button", { name: /remove bookmark/i });
    fireEvent.click(removeBtn);

    expect(useWorkspaceStore.getState().bookmarkedSlugs).toEqual(["deleted-note"]);
  });
});
