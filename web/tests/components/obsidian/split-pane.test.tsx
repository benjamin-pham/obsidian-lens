/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SplitPane } from "@/components/obsidian/split-pane";
import { fetchNotePreview } from "@/lib/obsidian/note-preview-cache";
import { useWorkspaceStore } from "@/stores/workspace-store";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("@/lib/obsidian/note-preview-cache", () => ({
  fetchNotePreview: vi.fn(),
}));

describe("SplitPane", () => {
  beforeEach(() => {
    pushMock.mockReset();
    useWorkspaceStore.setState({ splitNoteSlug: "alpha" });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("loads note via fetchNotePreview, intercepts internal links to stay in split pane, and supports Open in main / Close", async () => {
    vi.mocked(fetchNotePreview).mockResolvedValue({
      slug: "alpha",
      filePath: "alpha.md",
      title: "Alpha Split",
      tags: [],
      frontmatter: {},
      wordCount: 4,
      charCount: 20,
      html: '<p>See <a href="/notes/beta">Beta Link</a> and <a href="#sec-1">Jump Sec</a></p><h2 id="sec-1">Section 1</h2>',
      headings: [],
      backlinks: [
        {
          sourceSlug: "gamma",
          sourceTitle: "Gamma Backlink",
          excerpt: "Mentions Alpha",
        },
      ],
    });

    render(
      <SplitPane
        slug="alpha"
        notes={[
          { slug: "alpha", title: "Alpha Split", tags: [], aliases: [], excerpt: "" },
          { slug: "beta", title: "Beta", tags: [], aliases: [], excerpt: "" },
          { slug: "gamma", title: "Gamma Backlink", tags: [], aliases: [], excerpt: "" },
        ]}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Alpha Split" })).toBeTruthy();
    });

    // Clicking #heading inside SplitPane scrolls the heading inside SplitPane
    const headingEl = screen.getByRole("heading", { name: "Section 1" });
    const scrollSpy = vi.fn();
    headingEl.scrollIntoView = scrollSpy;
    fireEvent.click(screen.getByRole("link", { name: "Jump Sec" }));
    expect(scrollSpy).toHaveBeenCalled();

    // Clicking backlink inside SplitPane updates splitNoteSlug instead of navigating main pane
    fireEvent.click(screen.getByText("Gamma Backlink"));
    expect(useWorkspaceStore.getState().splitNoteSlug).toBe("gamma");
    expect(pushMock).not.toHaveBeenCalled();

    // Clicking internal link inside SplitPane updates splitNoteSlug instead of navigating main pane
    fireEvent.click(screen.getByRole("link", { name: "Beta Link" }));
    expect(useWorkspaceStore.getState().splitNoteSlug).toBe("beta");
    expect(pushMock).not.toHaveBeenCalled();

    // Open in main pushes route and closes split
    fireEvent.click(screen.getByRole("button", { name: "Open in main" }));
    expect(pushMock).toHaveBeenCalledWith("/notes/alpha");
    expect(useWorkspaceStore.getState().splitNoteSlug).toBeNull();
  });

  it("renders error state with Close button when fetchNotePreview rejects", async () => {
    vi.mocked(fetchNotePreview).mockRejectedValue(new Error("404"));

    render(<SplitPane slug="missing" notes={[]} />);

    await waitFor(() => {
      expect(screen.getByText(/unable to load note/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Close split pane" }));
    expect(useWorkspaceStore.getState().splitNoteSlug).toBeNull();
  });
});
