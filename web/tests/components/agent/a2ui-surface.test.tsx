// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { A2uiSurface } from "@/components/agent/a2ui/a2ui-surface";
import { buildSourcesSurface } from "@/lib/agent/a2ui";

afterEach(cleanup);

describe("A2uiSurface", () => {
  const sources = [
    { path: "a.md", quote: "quote A", heading: "H", title: "Title A" },
    { path: "b.md", quote: "quote B" },
  ];

  it("renders heading, cards and Mở buttons", () => {
    render(<A2uiSurface messages={buildSourcesSurface("s", sources)} onAction={() => {}} />);
    expect(screen.getByText("Nguồn tham khảo")).toBeTruthy();
    expect(screen.getByText("Title A")).toBeTruthy();
    expect(screen.getByText("quote B")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Mở" })).toHaveLength(2);
  });

  it("calls onAction with context", () => {
    const onAction = vi.fn();
    render(<A2uiSurface messages={buildSourcesSurface("s", sources)} onAction={onAction} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Mở" })[0]);
    expect(onAction).toHaveBeenCalledWith("open_note", {
      path: "a.md",
      quote: "quote A",
      heading: "H",
    });
  });

  it("renders unknown types as text and survives cycles", () => {
    const messages = [
      {
        version: "v0.9",
        updateComponents: {
          surfaceId: "s",
          components: [
            { id: "root", component: "Column", children: ["x", "root", "missing"] },
            { id: "x", component: "Weird", text: "hello <b>x</b>" },
          ],
        },
      },
    ];
    render(<A2uiSurface messages={messages} onAction={() => {}} />);
    expect(screen.getByText("hello <b>x</b>")).toBeTruthy();
  });

  it("renders nothing for empty messages", () => {
    const { container } = render(<A2uiSurface messages={[]} onAction={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});
