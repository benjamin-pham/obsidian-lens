/**
 * @vitest-environment jsdom
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuickSwitcher } from "@/components/search/quick-switcher";
import { useWorkspaceStore } from "@/stores/workspace-store";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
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
    useWorkspaceStore.setState({
      commandOpen: false,
      commandInitialQuery: "",
    });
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
});
