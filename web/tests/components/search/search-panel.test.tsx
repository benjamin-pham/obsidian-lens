/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchPanel } from "@/components/search/search-panel";
import { useWorkspaceStore } from "@/stores/workspace-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

describe("SearchPanel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useWorkspaceStore.setState({ searchQuery: "" });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("debounces 200ms, aborts stale fetches on rapid typing, and highlights matched text", async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Response(
        JSON.stringify({
          query: "next",
          totalNotes: 1,
          totalMatches: 1,
          results: [
            {
              slug: "guide",
              title: "Guide",
              filePath: "guide.md",
              tags: [],
              matchCount: 1,
              matches: [
                {
                  excerpt: "Learn nextjs routing",
                  matchStart: 6,
                  matchEnd: 10,
                },
              ],
            },
          ],
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SearchPanel />);
    const input = screen.getByPlaceholderText("Search vault...");

    fireEvent.change(input, { target: { value: "n" } });
    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
      await Promise.resolve();
    });

    fireEvent.change(input, { target: { value: "next" } });
    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/v/demo/search?q=n", "/api/v/demo/search?q=next"]);
    expect(signals[0]?.aborted).toBe(true);
    expect(screen.getByText("Guide")).toBeTruthy();
    const mark = screen.getByText("next");
    expect(mark.tagName.toLowerCase()).toBe("mark");
  });

  it("renders a clickable note link even when matches array is empty", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          query: "tag:#empty",
          totalNotes: 1,
          totalMatches: 1,
          results: [
            {
              slug: "empty-body",
              title: "Empty Body Note",
              filePath: "empty-body.md",
              tags: ["empty"],
              matchCount: 1,
              matches: [],
            },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<SearchPanel />);
    const input = screen.getByPlaceholderText("Search vault...");
    fireEvent.change(input, { target: { value: "tag:#empty" } });

    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
      await Promise.resolve();
    });

    const link = screen.getByRole("link", { name: "Empty Body Note" });
    expect(link.getAttribute("href")).toBe("/v/demo/notes/empty-body");
  });
});
