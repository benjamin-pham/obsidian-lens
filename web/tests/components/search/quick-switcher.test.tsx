/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { render } from "@/../tests/helpers/render-in-vault";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QuickSwitcher } from "@/components/search/quick-switcher";
import { useWorkspaceStore } from "@/stores/workspace-store";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

// jsdom lacks ResizeObserver & scrollIntoView used by cmdk
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
Element.prototype.scrollIntoView = vi.fn();

describe("QuickSwitcher", () => {
  beforeEach(() => {
    pushMock.mockReset();
    useWorkspaceStore.setState({
      commandOpen: false,
      commandInitialQuery: "",
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("clears stale search input when closed and reopened with the same initial query", () => {
    render(
      <QuickSwitcher
        notes={[
          {
            slug: "alpha",
            title: "Alpha",
            tags: ["dev"],
            aliases: [],
            excerpt: "",
          },
        ]}
      />
    );

    act(() => {
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    });
    const input = screen.getByPlaceholderText("Jump to note...") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "stale-query" } });
    expect(input.value).toBe("stale-query");

    // Simulate closing via Escape / backdrop (Dialog onOpenChange(false))
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(useWorkspaceStore.getState().commandOpen).toBe(false);

    // Reopen with Ctrl+K
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const reopenedInput = screen.getByPlaceholderText(
      "Jump to note..."
    ) as HTMLInputElement;
    expect(reopenedInput.value).toBe("");
  });

  it("navigates to selected note without prematurely mutating openTabs before route mount", () => {
    useWorkspaceStore.setState({ openTabs: [], commandOpen: true });

    render(
      <QuickSwitcher
        notes={[
          {
            slug: "alpha",
            title: "Alpha",
            tags: ["dev"],
            aliases: [],
            excerpt: "",
          },
        ]}
      />
    );

    fireEvent.click(screen.getByText("Alpha"));
    expect(pushMock).toHaveBeenCalledWith("/v/demo/notes/alpha");
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
  });
});
