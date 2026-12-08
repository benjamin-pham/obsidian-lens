/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphSettingsPanel } from "@/components/obsidian/graph-settings-panel";
import {
  createDefaultGraphSettings,
  type GraphSettings,
} from "@/lib/obsidian/graph-settings";

afterEach(cleanup);

describe("GraphSettingsPanel", () => {
  function setup(mode: "global" | "local" = "global") {
    let current = createDefaultGraphSettings(mode);
    const onChange = vi.fn((updater: (prev: GraphSettings) => GraphSettings) => {
      current = updater(current);
    });
    const onReset = vi.fn();
    const onToggleAnimate = vi.fn();
    const onClose = vi.fn();

    const utils = render(
      <GraphSettingsPanel
        mode={mode}
        settings={current}
        animating={false}
        onChange={onChange}
        onReset={onReset}
        onToggleAnimate={onToggleAnimate}
        onClose={onClose}
      />
    );
    return { ...utils, getCurrent: () => current, onChange, onReset, onToggleAnimate };
  }

  it("renders all 4 collapsible sections and updates filter inputs", () => {
    const { getCurrent } = setup("global");

    expect(screen.getByText("Filters")).toBeTruthy();
    expect(screen.getByText("Groups")).toBeTruthy();
    expect(screen.getByText("Display")).toBeTruthy();
    expect(screen.getByText("Forces")).toBeTruthy();

    // Local-only controls hidden in global mode
    expect(screen.queryByText(/Incoming links/i)).toBeNull();

    const searchInput = screen.getByLabelText("Filter graph nodes");
    fireEvent.change(searchInput, { target: { value: "#dev -path:archive" } });
    expect(getCurrent().filters.searchQuery).toBe("#dev -path:archive");

    fireEvent.click(screen.getByLabelText("Show tags"));
    expect(getCurrent().filters.showTags).toBe(true);

    fireEvent.click(screen.getByLabelText("Show orphans"));
    expect(getCurrent().filters.showOrphans).toBe(false);
  });

  it("shows depth and link direction toggles in local mode", () => {
    const { getCurrent } = setup("local");

    expect(screen.getByText(/Incoming links/i)).toBeTruthy();
    expect(screen.getByText(/Outgoing links/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "2" }));
    expect(getCurrent().filters.depth).toBe(2);

    fireEvent.click(screen.getByLabelText("Incoming links"));
    expect(getCurrent().filters.showIncoming).toBe(false);
  });

  it("adds, updates, and removes color groups, and triggers reset and animate", () => {
    const { getCurrent, rerender, onChange, onReset, onToggleAnimate } = setup("global");

    fireEvent.click(screen.getByRole("button", { name: "Groups" }));
    fireEvent.click(screen.getByRole("button", { name: /New group/i }));
    expect(getCurrent().groups).toHaveLength(1);

    rerender(
      <GraphSettingsPanel
        mode="global"
        settings={getCurrent()}
        animating={false}
        onChange={onChange}
        onReset={onReset}
        onToggleAnimate={onToggleAnimate}
        onClose={vi.fn()}
      />
    );

    const groupInput = screen.getByPlaceholderText("Query (e.g. #tag, path:dir)");
    fireEvent.change(groupInput, { target: { value: "#dev" } });
    expect(getCurrent().groups[0].query).toBe("#dev");

    fireEvent.click(screen.getByRole("button", { name: "Remove group" }));
    expect(getCurrent().groups).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(onReset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Display" }));
    fireEvent.click(screen.getByRole("button", { name: /Animate/i }));
    expect(onToggleAnimate).toHaveBeenCalledTimes(1);
  });
});
